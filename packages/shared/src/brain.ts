import { z } from "./zod";

/**
 * The AI brain contract. Only TEXT leaves the machine: the transcript (or a typed task) goes from main to
 * Groq over HTTPS (or, when Groq is rate-limited, to the backup: Zhipu's free GLM-4.7-Flash); audio,
 * speech-to-text and text-to-speech stay local. The renderer never sees a key.
 */

/** Groq model chosen on 2026-12-05 after the Task 9 spike (fast first token, better answers than gpt-oss-20b). */
export const BRAIN_MODEL = "openai/gpt-oss-120b";
/** The backup brain (user decision 2026-12-05): Zhipu's GLM-4.7-Flash, listed as free on docs.z.ai. */
export const FALLBACK_MODEL = "glm-4.7-flash";

export type BrainProvider = "groq" | "zhipu";
const GROQ_KEY = /^gsk_[A-Za-z0-9]{40,120}$/;
const ZHIPU_KEY = /^[A-Za-z0-9]{16,64}\.[A-Za-z0-9]{8,64}$/; // Zhipu keys are "<id>.<secret>"

/** A Groq key ("gsk_…") or a Zhipu GLM key ("<id>.<secret>") as the user pastes it. Checked so the page cannot store arbitrary text. */
export const BrainKeySchema = z
  .string()
  .trim()
  .refine((key) => GROQ_KEY.test(key) || ZHIPU_KEY.test(key), "not a Groq or GLM API key");

/** Which brain a (valid) key belongs to. */
export const keyProvider = (key: string): BrainProvider => (key.startsWith("gsk_") ? "groq" : "zhipu");

const KeySourceSchema = z.enum(["keychain", "env", "none"]);

/** Whether answers can be fetched; where the key came from. The key itself is never sent to the renderer. */
export const BrainStatusSchema = z.object({
  configured: z.boolean(),
  /** "keychain": saved in the panel (encrypted); "env": GROQ_API_KEY in development; "none". */
  source: KeySourceSchema,
  model: z.string(),
  /** The backup brain, used when Groq is rate-limited: its own key (ZHIPU_API_KEY in development). */
  fallback: z.object({ configured: z.boolean(), source: KeySourceSchema, model: z.string() }),
});
export type BrainStatus = z.infer<typeof BrainStatusSchema>;

/** A task typed in the panel. */
export const TaskTextSchema = z.string().trim().min(1).max(1000);

/** The answer to a typed task: the text, or a plain-English reason it failed. */
export type AskResult = { ok: true; text: string } | { ok: false; message: string };
