import { z } from "./zod";

/**
 * Cooperative Control (Task 10, P3): main ↔ renderer contract for a task paused because the user took over.
 * The renderer only ever ANSWERS (Continue with an id, Stop with an id); main owns the checkpoint, checks the id,
 * and is the only one that can clear the host's latch. Events carry plain step descriptions and the kind of
 * activity, never screen text, keys or positions.
 */
const line = z.string().max(200);
const id = z.uuid();

export const ACTIVITY_KINDS = ["focus", "window", "value", "app", "click", "scroll", "key", "gone", "secure-input", "screen-locked", "sleep", "session", "monitor-lost"] as const;
export const ActivityKindSchema = z.enum(ACTIVITY_KINDS);
export type ActivityKind = z.infer<typeof ActivityKindSchema>;

/** main → renderer. */
export const AutomationEventSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("paused"),
    id,
    reason: ActivityKindSchema,
    /** Steps already done, in plain words ("Open Mail"). */
    done: z.array(line).max(20),
    /** Steps still to do. */
    left: z.array(line).max(20),
    /** Set when a step's outcome is uncertain: what to ask the user ("Did I click “Send” in Mail?"). */
    question: line.optional(),
  }),
  z.strictObject({ type: z.literal("resumed"), id }),
  /** The paused task is over: finished, stopped, failed or expired. `say` is what Reze reports. */
  z.strictObject({ type: z.literal("ended"), id, say: z.string().max(500) }),
]);
export type AutomationEvent = z.infer<typeof AutomationEventSchema>;

/** renderer → main: Continue. `uncertain` answers the question about an uncertain step. */
export const AutomationResumeSchema = z.strictObject({ id, uncertain: z.enum(["happened", "redo"]).optional() });
export type AutomationResume = z.infer<typeof AutomationResumeSchema>;
/** renderer → main: Stop (terminal). */
export const AutomationStopSchema = z.strictObject({ id });
export type AutomationStop = z.infer<typeof AutomationStopSchema>;
/** main's answer to Continue or Stop: whether it was accepted (a stale or unknown id is a no-op). */
export type AutomationAnswer = { accepted: boolean };
