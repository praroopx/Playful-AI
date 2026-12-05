import type { ActionRequest } from "@desktop-agent/shared";

/**
 * The provider-neutral brain. It reads the conversation and streams back spoken text and structured action
 * requests. Groq (groq.ts) is one implementation; nothing outside brain/ knows which provider runs.
 */
export type BrainMessage = { role: "user" | "assistant"; content: string };
export type BrainEvent = { type: "text"; delta: string } | { type: "action"; request: ActionRequest };

export interface Brain {
  /** Streams one reply. Aborting `signal` stops the request at once. Throws BrainError. */
  stream(system: string, history: BrainMessage[], signal: AbortSignal): AsyncIterable<BrainEvent>;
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
