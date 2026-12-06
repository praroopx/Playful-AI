import { type Brain, BrainError, type BrainEvent, type BrainMessage, type ToolSpec } from "./brain";

export type FallbackEntry = {
  brain: Brain;
  /** Whether this brain has a key right now. */
  available(): boolean;
};

/** Worth switching providers for. A bad key or request is not: switching would hide it. */
const SWITCHABLE = new Set<BrainError["kind"]>(["rate-limit", "server", "offline", "timeout"]);
/** How long to skip a failing brain when it did not say how long. */
const DEFAULT_COOLDOWN_MS = 60_000;

/**
 * Tries brains in order (Groq, then the GLM backup). A brain that fails BEFORE its answer starts (rate limit,
 * outage) hands over to the next; once an answer has started nothing is retried, so no words repeat. A
 * brain that failed is skipped until its wait (or a minute) is over. Provider-neutral: it only sees Brain.
 */
export function createFallbackBrain(entries: FallbackEntry[], now: () => number = Date.now): Brain {
  const coolUntil = new Map<FallbackEntry, number>();
  return {
    async *stream(system: string, history: BrainMessage[], signal: AbortSignal, tools?: ToolSpec[]): AsyncIterable<BrainEvent> {
      const ready = entries.filter((e) => e.available());
      if (!ready.length) throw new BrainError("no-key", "I need an API key to answer.");
      const warm = ready.filter((e) => (coolUntil.get(e) ?? 0) <= now());
      const order = warm.length ? warm : ready; // everyone cooling down: try them anyway rather than refuse
      let last: unknown;
      for (const entry of order) {
        let started = false;
        try {
          for await (const event of entry.brain.stream(system, history, signal, tools)) {
            started = true;
            yield event;
          }
          return;
        } catch (error) {
          if (started || !(error instanceof BrainError) || !SWITCHABLE.has(error.kind)) throw error;
          // Skip it for a while so the next turn does not wait out the same limit, outage or stall.
          coolUntil.set(entry, now() + (error.retryAfterMs ?? DEFAULT_COOLDOWN_MS));
          last = error;
        }
      }
      throw last;
    },
  };
}
