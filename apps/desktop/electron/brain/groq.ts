import { ActionRequestSchema, BRAIN_MODEL } from "@desktop-agent/shared";
import { type Brain, BrainError, type BrainEvent, type BrainMessage, type ToolSpec } from "./brain";

/** Fixed hosts: a key is only ever sent to its own provider. */
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

/** The one tool: a structured, provider-neutral action request (see ActionRequestSchema). Nothing executes it in Task 9. */
const ACTION_TOOL = {
  type: "function",
  function: {
    name: "request_desktop_action",
    description:
      "Ask the desktop agent to do something on the user's computer (open or control apps, media, files, messages, settings). Use it whenever the user asks for an action; never claim you did it yourself.",
    parameters: {
      type: "object",
      properties: {
        intent: { type: "string", description: "Short verb phrase, e.g. 'open app', 'play music', 'delete files'" },
        app: { type: "string", description: "The app involved, if any" },
        details: { type: "string", description: "Anything else needed to do it" },
        summary: { type: "string", description: "A short natural phrase of what the user wants, e.g. 'open Spotify and play jazz'" },
        sensitive: { type: "boolean", description: "True if it sends, deletes, buys, or changes settings" },
      },
      required: ["intent", "sensitive"],
    },
  },
} as const;

export type GroqBrainOptions = {
  /** Read on every request, so a key saved in the panel takes effect at once. Never logged. */
  key: () => string | null;
  fetch?: typeof globalThis.fetch;
  model?: string;
  /** Only the voice end-to-end test changes this (a local fake Groq); see main.ts. */
  url?: string;
  /** The longest silence allowed: before the reply starts, and between any two pieces of it. */
  timeoutMs?: number;
};

/** Any OpenAI-compatible streaming chat API (Groq is the one in use). */
export type ChatBrainOptions = GroqBrainOptions & {
  /** Shown in messages: "Groq’s limit is reached…". */
  name: string;
  url: string;
  model: string;
  /** Provider-specific request fields (reasoning switches, the output-length field). */
  body: Record<string, unknown>;
};

const retryMs = (value: string | null) => {
  const s = Number(value);
  return Number.isFinite(s) && s > 0 ? s * 1000 : undefined;
};

const secondsText = (value: string | null) => {
  const s = Math.ceil(Number(value));
  return Number.isFinite(s) && s > 0 ? `${s} seconds` : "a moment";
};

/** The Groq implementation of Brain (the primary brain). */
export function createGroqBrain({ model = BRAIN_MODEL, url = GROQ_URL, ...rest }: GroqBrainOptions): Brain {
  return createChatBrain({
    ...rest,
    name: "Groq",
    url,
    model,
    body: {
      reasoning_effort: "low",
      include_reasoning: false, // the hidden reasoning must never reach speech or captions
      max_completion_tokens: 1024, // counts gpt-oss's hidden reasoning tokens too
    },
  });
}

/** Streaming chat with one tool against any OpenAI-compatible API. */
export function createChatBrain({ key, fetch = globalThis.fetch, model, url, name, body, timeoutMs = 15_000 }: ChatBrainOptions): Brain {
  return {
    async *stream(system: string, history: BrainMessage[], signal: AbortSignal, tools?: ToolSpec[]): AsyncIterable<BrainEvent> {
      const apiKey = key();
      if (!apiKey) throw new BrainError("no-key", `I need a ${name} key to answer.`);

      // An idle timer, re-armed by every piece of the stream, so a reply that stalls mid-way also ends.
      const timeout = new AbortController();
      let timer = setTimeout(() => timeout.abort(), timeoutMs);
      const rearm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => timeout.abort(), timeoutMs);
      };
      const both = AbortSignal.any([signal, timeout.signal]);
      const calls: { id: string; name: string; args: string }[] = [];
      let usage: { prompt: number; completion: number } | undefined;
      try {
        let response: Response;
        try {
          response = await fetch(url, {
            method: "POST",
            signal: both,
            headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              model,
              stream: true,
              ...body,
              tools: tools ? tools.map((t) => ({ type: "function", function: t })) : [ACTION_TOOL],
              tool_choice: "auto",
              messages: [{ role: "system", content: system }, ...history.map(wireMessage)],
            }),
          });
        } catch {
          if (signal.aborted) return; // the user interrupted: not an error
          if (timeout.signal.aborted) throw new BrainError("timeout", `${name} took too long to answer. Try again.`);
          throw new BrainError("offline", `I can’t reach ${name}. Check your internet connection.`);
        }
        rearm();

        if (!response.ok) {
          // The body is never read or shown: it can echo request details. Only the status decides the message.
          void response.body?.cancel().catch(() => {});
          if (response.status === 401 || response.status === 403) throw new BrainError("auth", `${name} didn’t accept the key. Check it in the panel.`);
          if (response.status === 429) throw new BrainError("rate-limit", `${name}’s limit is reached. Try again in ${secondsText(response.headers.get("retry-after"))}.`, retryMs(response.headers.get("retry-after")));
          // An outage is worth trying the backup for; any other 4xx is our request's fault and would fail there too.
          if (response.status >= 500 || response.status === 408) throw new BrainError("server", `${name} had a problem answering. Try again.`);
          throw new BrainError("bad-response", `${name} couldn’t take that request. Try rephrasing it.`);
        }
        if (!response.body) throw new BrainError("bad-response", `${name} sent an empty answer.`);

        try {
          for await (const data of sseData(response.body, rearm)) {
            const payload = JSON.parse(data) as { choices?: { delta?: StreamDelta }[]; error?: unknown; usage?: Usage; x_groq?: { usage?: Usage } };
            const counted = payload.x_groq?.usage ?? payload.usage;
            if (counted && typeof counted.prompt_tokens === "number") usage = { prompt: counted.prompt_tokens, completion: counted.completion_tokens ?? 0 };
            if (payload.error) {
              const recovered = tools ? recoverToolCall(payload.error, tools) : null;
              if (!recovered) throw new BrainError("server", `${name} had a problem answering. Try again.`);
              calls.length = 0;
              calls.push(recovered);
              break;
            }
            const delta = payload.choices?.[0]?.delta ?? {};
            if (delta.content) yield { type: "text", delta: delta.content }; // delta.reasoning is ignored on purpose
            for (const call of delta.tool_calls ?? []) {
              const slot = (calls[call.index ?? 0] ??= { id: "", name: "", args: "" });
              if (call.id) slot.id = call.id;
              if (call.function?.name) slot.name = call.function.name;
              if (call.function?.arguments) slot.args += call.function.arguments;
            }
          }
        } catch (error) {
          if (signal.aborted) return;
          if (error instanceof BrainError) throw error;
          if (timeout.signal.aborted) throw new BrainError("timeout", `${name} took too long to answer. Try again.`);
          if (error instanceof SyntaxError) throw new BrainError("bad-response", `${name} sent an answer I couldn’t read.`);
          throw new BrainError("offline", `The connection to ${name} dropped. Try again.`);
        }
      } finally {
        clearTimeout(timer);
      }

      for (const [index, call] of calls.entries()) {
        if (!call) continue;
        let args: unknown;
        try {
          args = JSON.parse(call.args || "{}");
        } catch {
          continue; // malformed: drop it rather than act on a guess
        }
        if (tools) {
          if (tools.some((t) => t.name === call.name)) yield { type: "tool", call: { id: call.id || `call_${index}`, name: call.name, args } };
          continue;
        }
        if (call.name !== ACTION_TOOL.function.name) continue;
        const request = ActionRequestSchema.safeParse(args);
        if (request.success) yield { type: "action", request: request.data };
      }
      if (usage) yield { type: "usage", promptTokens: usage.prompt, completionTokens: usage.completion };
    },
  };
}

/**
 * Groq refuses a tool call whose name or arguments miss the offered schema (`tool_use_failed`) and sends back what the
 * model wrote. gpt-oss sometimes garbles the name ("type_submit_plan", R3 live). A call is recovered only when its name
 * is an offered tool's, or ends with exactly one offered tool's name, and its arguments are an object; agent-core then
 * validates it like any call. Anything else stays an error.
 */
function recoverToolCall(error: unknown, tools: readonly { name: string }[]): { id: string; name: string; args: string } | null {
  const e = error as { code?: unknown; failed_generation?: unknown };
  if (e?.code !== "tool_use_failed" || typeof e.failed_generation !== "string") return null;
  let call: { name?: unknown; arguments?: unknown };
  try {
    call = JSON.parse(e.failed_generation);
  } catch {
    return null;
  }
  if (typeof call?.name !== "string" || !call.arguments || typeof call.arguments !== "object" || Array.isArray(call.arguments)) return null;
  const written = call.name;
  const exact = tools.find((t) => t.name === written);
  // Only the garbles seen from gpt-oss: a channel word glued to the name ("type_submit_plan"), never any prefix
  // ("dont_open_app" must not become open_app).
  const garbled = /^(?:type|functions?|tool|assistant)[_.]+(.+)$/.exec(written)?.[1];
  const tool = exact ?? tools.find((t) => t.name === garbled);
  return tool ? { id: "call_recovered", name: tool.name, args: JSON.stringify(call.arguments) } : null;
}

type Usage = { prompt_tokens?: number; completion_tokens?: number };
type StreamDelta = {
  content?: string;
  reasoning?: string;
  tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[];
};

/** Our provider-neutral message in the OpenAI-compatible wire format. */
function wireMessage(message: BrainMessage) {
  if (message.role === "tool") return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
  if ("toolCalls" in message) {
    return {
      role: "assistant",
      content: message.content,
      tool_calls: message.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })),
    };
  }
  return message;
}

/** Yields the `data:` payloads of a server-sent-event stream, joining lines split across chunks; stops at [DONE]. */
async function* sseData(body: ReadableStream<Uint8Array>, onChunk: () => void): AsyncIterable<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    onChunk();
    buffer += decoder.decode(chunk, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      if (data) yield data;
    }
  }
}
