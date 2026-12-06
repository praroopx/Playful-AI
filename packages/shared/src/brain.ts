import { z } from "./zod";

/**
 * The AI brain contract. Only TEXT leaves the machine: the transcript (or a typed task) goes from main to
 * Groq over HTTPS; audio, speech-to-text and text-to-speech stay local. The renderer never sees a key.
 */

/** Groq model chosen on 2026-12-05 after the Task 9 spike (fast first token, better answers than gpt-oss-20b). */
export const BRAIN_MODEL = "openai/gpt-oss-120b";
const GROQ_KEY = /^gsk_[A-Za-z0-9]{40,120}$/;

/** A Groq key ("gsk_…") as the user pastes it. Checked so the page cannot store arbitrary text. (The GLM backup was removed, user, 2026-12-06.) */
export const BrainKeySchema = z.string().trim().regex(GROQ_KEY, "not a Groq API key");

const KeySourceSchema = z.enum(["keychain", "env", "none"]);

/** Whether answers can be fetched; where the key came from. The key itself is never sent to the renderer. */
export const BrainStatusSchema = z.object({
  configured: z.boolean(),
  /** "keychain": saved in the panel (encrypted); "env": GROQ_API_KEY in development; "none". */
  source: KeySourceSchema,
  model: z.string(),
});
export type BrainStatus = z.infer<typeof BrainStatusSchema>;

/** A task typed in the panel. */
export const TaskTextSchema = z.string().trim().min(1).max(1000);

/** The answer to a typed task: the text, or a plain-English reason it failed. */
export type AskResult = { ok: true; text: string } | { ok: false; message: string };
