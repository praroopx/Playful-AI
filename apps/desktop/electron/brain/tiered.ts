import { type Brain, BrainError, type BrainEvent, type BrainMessage, type ToolSpec } from "./brain";

/** The cheap, fast model every request tries first (Groq). */
export const SMALL_MODEL = "openai/gpt-oss-20b";

export type TieredBrainDeps = {
  small: Brain;
  large: Brain;
  /** Whether submit_plan's arguments are a plan agent-core would run (validatePlan(...).ok in production). */
  validPlan: (args: unknown) => boolean;
  log?: (line: string) => void;
};

/**
 * Worth asking the large model: the small one answered badly, or hit its own limit. Groq counts limits per model,
 * so the large model's quota is separate. "server" also covers a refused tool call (tool_use_failed): groq.ts
 * gives both the same kind. A bad key, no connection or a stall would fail the same way: those are rethrown.
 */
const ESCALATE = new Set<BrainError["kind"]>(["bad-response", "server", "rate-limit"]);

/**
 * Small model first, large model only when the small one's answer is unusable. The small reply is buffered whole
 * (it is fast) and judged before anything is yielded, so an escalated turn never speaks twice. Usage from both calls
 * is yielded for cost tracking.
 */
export function createTieredBrain({ small, large, validPlan, log }: TieredBrainDeps): Brain {
  return {
    async *stream(system: string, history: BrainMessage[], signal: AbortSignal, tools?: ToolSpec[]): AsyncIterable<BrainEvent> {
      const events: BrainEvent[] = [];
      let why: string | null = null;
      try {
        for await (const event of small.stream(system, history, signal, tools)) events.push(event);
      } catch (error) {
        if (signal.aborted) return;
        if (!(error instanceof BrainError) || !ESCALATE.has(error.kind)) throw error;
        why = `small model failed (${error.kind})`;
      }
      if (signal.aborted) return;
      for (const event of events) {
        if (why || event.type !== "tool") continue;
        if (!tools?.some((t) => t.name === event.call.name)) why = `small model called a tool it was not offered (${event.call.name})`;
        else if (event.call.name === "submit_plan" && !validPlan(event.call.args)) why = "small model's submit_plan failed validation";
      }
      if (!why) {
        yield* events;
        return;
      }
      log?.(`tiered: escalating to the large model: ${why}`);
      for (const event of events) if (event.type === "usage") yield event;
      yield* large.stream(system, history, signal, tools);
    },
  };
}
