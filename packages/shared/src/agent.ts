import { z } from "./zod";

/**
 * What the brain asks the desktop to do. Provider-neutral: any brain (Groq today) produces these, and the
 * execution layer (Task 10) consumes them, so either side can be replaced on its own. In Task 9 nothing
 * executes them: the agent only says, honestly, that it cannot act yet.
 */
export const ActionRequestSchema = z.object({
  /** A short verb phrase: "open app", "play music", "delete screenshots". */
  intent: z.string().trim().min(1).max(200),
  app: z.string().trim().max(100).optional(),
  details: z.string().trim().max(1000).optional(),
  /** A short natural phrase of what the user wants, e.g. "open Spotify and play jazz": for the spoken reply. */
  summary: z.string().trim().max(200).optional(),
  /** True when it sends, deletes, buys or changes settings: Task 10 must ask the user first. */
  sensitive: z.boolean(),
});
export type ActionRequest = z.infer<typeof ActionRequestSchema>;
