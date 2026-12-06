import { describe, expect, test } from "bun:test";
import { BRAIN_MODEL } from "@desktop-agent/shared";
import { BrainError, type BrainEvent } from "./brain";
import { createGroqBrain } from "./groq";

const KEY = `gsk_${"a1B2".repeat(13)}`;
const sse = (...chunks: object[]) => chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
const delta = (d: object, finish?: string) => ({ choices: [{ delta: d, finish_reason: finish ?? null }] });

function fakeFetch(body: string | ((init: RequestInit) => Promise<Response>), status = 200, headers: Record<string, string> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (typeof body === "function") return body(init);
    // Split the stream at odd places so the parser must join lines across chunks.
    const bytes = new TextEncoder().encode(body);
    const stream = new ReadableStream({
      start(c) {
        for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7));
        c.close();
      },
    });
    return new Response(stream, { status, headers });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

async function collect(iterable: AsyncIterable<BrainEvent>) {
  const out: BrainEvent[] = [];
  for await (const e of iterable) out.push(e);
  return out;
}

const run = (f: ReturnType<typeof fakeFetch>, key: string | null = KEY, signal = new AbortController().signal) =>
  collect(createGroqBrain({ key: () => key, fetch: f.fetch, timeoutMs: 1000 }).stream("system", [{ role: "user", content: "hi" }], signal));

describe("Groq brain", () => {
  test("streams text deltas and sends the agreed request (model, no reasoning in the output, tools)", async () => {
    const f = fakeFetch(sse(delta({ role: "assistant" }), delta({ content: "Tokyo" }), delta({ content: " is the capital." }, "stop")));
    expect(await run(f)).toEqual([
      { type: "text", delta: "Tokyo" },
      { type: "text", delta: " is the capital." },
    ]);
    const { url, init } = f.calls[0];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ model: BRAIN_MODEL, stream: true, reasoning_effort: "low", include_reasoning: false, tool_choice: "auto" });
    expect(body.messages[0]).toEqual({ role: "system", content: "system" });
    expect(body.tools[0].function.name).toBe("request_desktop_action");
  });

  test("hidden reasoning is never passed on, even if the provider sends it", async () => {
    const f = fakeFetch(sse(delta({ reasoning: "secret thoughts" }), delta({ content: "Hi." }, "stop")));
    expect(await run(f)).toEqual([{ type: "text", delta: "Hi." }]);
  });

  test("a tool call whose arguments arrive in pieces becomes one validated action request", async () => {
    const f = fakeFetch(
      sse(
        delta({ tool_calls: [{ index: 0, function: { name: "request_desktop_action", arguments: '{"intent":"open app",' } }] }),
        delta({ tool_calls: [{ index: 0, function: { arguments: '"app":"Spotify","sensitive":false}' } }] }, "tool_calls"),
      ),
    );
    expect(await run(f)).toEqual([{ type: "action", request: { intent: "open app", app: "Spotify", sensitive: false } }]);
  });

  test("a malformed tool call is dropped, not thrown at the user", async () => {
    const f = fakeFetch(sse(delta({ tool_calls: [{ index: 0, function: { name: "request_desktop_action", arguments: '{"intent":' } }] }, "tool_calls")));
    expect(await run(f)).toEqual([]);
  });

  test("no key: a clear error before any network call", async () => {
    const f = fakeFetch(sse());
    await expect(run(f, null)).rejects.toMatchObject({ kind: "no-key" });
    expect(f.calls).toHaveLength(0);
  });

  test("HTTP errors become plain-English errors, and the key never appears in them", async () => {
    const cases: [number, Record<string, string>, string][] = [
      [401, {}, "auth"],
      [429, { "retry-after": "12" }, "rate-limit"],
      [503, {}, "server"],
    ];
    for (const [status, headers, kind] of cases) {
      const error = (await run(fakeFetch(`{"error":{"message":"bad ${KEY}"}}`, status, headers)).catch((e) => e)) as BrainError;
      expect(error).toBeInstanceOf(BrainError);
      expect(error.kind).toBe(kind as BrainError["kind"]);
      expect(error.message).not.toContain(KEY);
    }
    const limited = (await run(fakeFetch("", 429, { "retry-after": "12" })).catch((e) => e)) as BrainError;
    expect(limited.message).toContain("12 seconds");
  });

  test("no network becomes 'offline'", async () => {
    const f = fakeFetch(() => Promise.reject(new TypeError("fetch failed")));
    await expect(run(f)).rejects.toMatchObject({ kind: "offline" });
  });

  test("a stalled reply times out", async () => {
    // Never answers; like real fetch, it rejects only when its signal aborts.
    const f = fakeFetch(
      (init) => new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
    );
    await expect(run(f)).rejects.toMatchObject({ kind: "timeout" });
  });

  test("aborting stops the request quietly (no error, no events)", async () => {
    const controller = new AbortController();
    const f = fakeFetch(
      () =>
        new Promise<Response>((_, reject) => {
          controller.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    const pending = run(f, KEY, controller.signal);
    controller.abort();
    expect(await pending).toEqual([]);
  });

  test("a stream that stalls after the headers times out instead of hanging (review finding 2)", async () => {
    const f = fakeFetch(async (init) => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode(sse(delta({ content: "Hel" })).replace("data: [DONE]\n\n", "")));
          init.signal?.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
        },
      });
      return new Response(body, { status: 200 });
    });
    const brain = createGroqBrain({ key: () => KEY, fetch: f.fetch, timeoutMs: 200 });
    await expect(collect(brain.stream("s", [], new AbortController().signal))).rejects.toMatchObject({ kind: "timeout" });
  });

  test("an error Groq sends inside the stream becomes a plain error, not an empty answer (review finding 6)", async () => {
    const f = fakeFetch(`data: ${JSON.stringify({ error: { message: "model overloaded" } })}\n\n`);
    await expect(run(f)).rejects.toMatchObject({ kind: "server" });
  });

  // R3 live (2026-12-06): gpt-oss sometimes garbles the tool's name ("type_submit_plan"); Groq then rejects the call
  // in-stream (tool_use_failed) and sends the model's output back. A call to an offered tool is recovered from it.
  describe("tool_use_failed: recovering the model's call", () => {
    const tools = [
      { name: "submit_plan", description: "Plan.", parameters: { type: "object" } },
      { name: "explore", description: "Explore.", parameters: { type: "object" } },
    ];
    const failed = (generation: string) =>
      fakeFetch(`data: ${JSON.stringify({ error: { type: "invalid_request_error", code: "tool_use_failed", failed_generation: generation } })}\n\n`);
    const plan = (f: ReturnType<typeof fakeFetch>) => collect(createGroqBrain({ key: () => KEY, fetch: f.fetch, timeoutMs: 1000 }).stream("s", [], new AbortController().signal, tools));

    test("a garbled name ending in an offered tool's name is that tool, with the model's arguments", async () => {
      const events = await plan(failed(JSON.stringify({ name: "type_submit_plan", arguments: { skill: "play_music", params: { app: "Spotify" } } })));
      expect(events).toEqual([{ type: "tool", call: { id: "call_recovered", name: "submit_plan", args: { skill: "play_music", params: { app: "Spotify" } } } }]);
    });

    test("an exact name is recovered too (a schema mismatch Groq refused)", async () => {
      expect((await plan(failed(JSON.stringify({ name: "explore", arguments: { goal: "look" } }))))[0]).toMatchObject({ type: "tool", call: { name: "explore" } });
    });

    test("anything else is still a plain error: an unknown tool, unreadable output, or no tools offered", async () => {
      await expect(plan(failed(JSON.stringify({ name: "rm_rf", arguments: {} })))).rejects.toMatchObject({ kind: "server" });
      await expect(plan(failed(JSON.stringify({ name: "dont_explore", arguments: {} })))).rejects.toMatchObject({ kind: "server" }); // only known garbles
      await expect(plan(failed("not json"))).rejects.toMatchObject({ kind: "server" });
      await expect(plan(failed(JSON.stringify({ name: "submit_plan", arguments: "x" })))).rejects.toMatchObject({ kind: "server" });
      await expect(run(failed(JSON.stringify({ name: "submit_plan", arguments: {} })))).rejects.toMatchObject({ kind: "server" });
    });
  });

  test("a 4xx error (bad or too-long request) is not an outage, so it never switches providers (review M2)", async () => {
    for (const status of [400, 404, 413, 422]) {
      const error = (await run(fakeFetch("{}", status)).catch((e) => e)) as BrainError;
      expect(error.kind).toBe("bad-response");
    }
    const outage = (await run(fakeFetch("{}", 502)).catch((e) => e)) as BrainError;
    expect(outage.kind).toBe("server");
  });

  test("a tool call without an index is still read (review L11)", async () => {
    const f = fakeFetch(sse(delta({ tool_calls: [{ function: { name: "request_desktop_action", arguments: '{"intent":"open app","sensitive":false}' } }] })));
    expect(await run(f)).toEqual([{ type: "action", request: { intent: "open app", sensitive: false } }]);
  });

  test("with tools given, those replace the action tool and every call comes back with its id and parsed arguments (Task 10)", async () => {
    const tools = [{ name: "open_app", description: "Open an app.", parameters: { type: "object", properties: { app: { type: "string" } } } }];
    const f = fakeFetch(
      sse(
        delta({ tool_calls: [{ index: 0, id: "call_1", function: { name: "open_app", arguments: '{"app":' } }] }),
        delta({ tool_calls: [{ index: 0, function: { arguments: '"Spotify"}' } }] }),
        delta({ tool_calls: [{ index: 1, id: "call_2", function: { name: "open_app", arguments: "{broken" } }] }),
      ),
    );
    const brain = createGroqBrain({ key: () => KEY, fetch: f.fetch, timeoutMs: 1000 });
    const history = [
      { role: "user" as const, content: "open spotify" },
      { role: "assistant" as const, content: "", toolCalls: [{ id: "c0", name: "read_app", args: { app: "X" } }] },
      { role: "tool" as const, toolCallId: "c0", content: "done: ok" },
    ];
    expect(await collect(brain.stream("system", history, new AbortController().signal, tools))).toEqual([
      { type: "tool", call: { id: "call_1", name: "open_app", args: { app: "Spotify" } } }, // the malformed second call is dropped
    ]);
    const sent = JSON.parse(String(f.calls[0]!.init.body));
    expect(sent.tools).toEqual([{ type: "function", function: tools[0] }]);
    expect(sent.messages.slice(1)).toEqual([
      { role: "user", content: "open spotify" },
      { role: "assistant", content: "", tool_calls: [{ id: "c0", type: "function", function: { name: "read_app", arguments: '{"app":"X"}' } }] },
      { role: "tool", tool_call_id: "c0", content: "done: ok" },
    ]);
  });

  test("token usage from the stream's last chunk is reported as a usage event (Groq x_groq.usage or plain usage)", async () => {
    const f = fakeFetch(sse(delta({ content: "Hi" }), { choices: [], x_groq: { usage: { prompt_tokens: 1200, completion_tokens: 30 } } }));
    expect(await run(f)).toEqual([
      { type: "text", delta: "Hi" },
      { type: "usage", promptTokens: 1200, completionTokens: 30 },
    ]);
    const g = fakeFetch(sse(delta({ content: "Yo" }), { choices: [], usage: { prompt_tokens: 9, completion_tokens: 2 } }));
    expect((await run(g)).at(-1)).toEqual({ type: "usage", promptTokens: 9, completionTokens: 2 });
  });
});
