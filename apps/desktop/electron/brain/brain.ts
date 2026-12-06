import type { ActionRequest } from "@desktop-agent/shared";

/**
 * The provider-neutral brain. It reads the conversation and streams back spoken text and structured action
 * requests. Groq (groq.ts) is one implementation; nothing outside brain/ knows which provider runs.
 */
export type ChatMessage = { role: "user" | "assistant"; content: string };
/** A tool the brain may call (Task 10: generated from the action catalog). `parameters` is a JSON Schema. */
export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };
export type ToolCall = { id: string; name: string; args: unknown };
/** A conversation turn, or (inside one task) the brain's tool call and the tool's result. */
export type BrainMessage = ChatMessage | { role: "assistant"; content: string; toolCalls: ToolCall[] } | { role: "tool"; toolCallId: string; content: string };
export type BrainEvent =
  | { type: "text"; delta: string }
  | { type: "action"; request: ActionRequest }
  | { type: "tool"; call: ToolCall }
  /** Tokens the provider counted for this call, when it reports them (last event). */
  | { type: "usage"; promptTokens: number; completionTokens: number };

export interface Brain {
  /**
   * Streams one reply. Aborting `signal` stops the request at once. Throws BrainError. Without `tools` the brain
   * may only ask for actions (request_desktop_action → "action" events); with them it calls those tools ("tool").
   */
  stream(system: string, history: BrainMessage[], signal: AbortSignal, tools?: ToolSpec[]): AsyncIterable<BrainEvent>;
}

export type BrainErrorKind = "no-key" | "auth" | "rate-limit" | "offline" | "timeout" | "server" | "bad-response";

/** A failure with a plain-English message that is safe to show and speak (never contains the key). */
export class BrainError extends Error {
  constructor(
    readonly kind: BrainErrorKind,
    message: string,
    /** For "rate-limit": how long the provider asked us to wait, when it said. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}
