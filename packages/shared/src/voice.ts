import { z } from "./zod";

/**
 * The voice contract shared by main, preload and renderer. All audio stays on this machine:
 * the renderer captures it, main validates it, an isolated utility process runs Parakeet (speech to
 * text) and Kokoro (text to speech) offline. Nothing here is sent over the network.
 */

/** Parakeet expects 16 kHz mono float samples in [-1, 1]. */
export const VOICE_SAMPLE_RATE = 16_000;
/** One audio chunk from the renderer: at most half a second. */
export const MAX_CHUNK_SAMPLES = VOICE_SAMPLE_RATE / 2;
/** One utterance: at most 30 seconds; main stops listening beyond this. */
export const MAX_UTTERANCE_SECONDS = 30;
export const MAX_UTTERANCE_SAMPLES = VOICE_SAMPLE_RATE * MAX_UTTERANCE_SECONDS;
/** Text Kokoro will speak in one go. */
export const MAX_SPEAK_CHARS = 300;

/** A chunk of microphone audio from the renderer: 16 kHz mono Float32, non-empty, bounded, finite, in [-1, 1]. */
export const VoiceAudioChunkSchema = z
  .instanceof(Float32Array)
  .refine((a) => a.length > 0 && a.length <= MAX_CHUNK_SAMPLES, `chunk must hold 1-${MAX_CHUNK_SAMPLES} samples`)
  .refine((a) => a.every((s) => Number.isFinite(s) && s >= -1 && s <= 1), "samples must be finite and within [-1, 1]");

/** Every hold-to-talk turn gets a new id from main ("listening"); audio and requests name the turn they belong to. */
export const VoiceTurnSchema = z.number().int().positive();

/** What the renderer may ask main to open for voice: two fixed actions, never a URL. */
export const VoiceAccessRequestSchema = z.enum(["accessibility", "microphone-settings"]);
export type VoiceAccessRequest = z.infer<typeof VoiceAccessRequestSchema>;

/** Text to speak: non-empty, bounded. */
export const SpeakTextSchema = z.string().trim().min(1).max(MAX_SPEAK_CHARS);

/** Why voice cannot run right now; each has an honest message in the UI. */
export type VoiceUnavailableReason = "models-missing" | "microphone-denied" | "microphone-lost" | "engine-error" | "brain-error"; // brain-error: `detail` says why in plain English

/** Main → renderer: everything the pill needs to show and do for one hold-to-talk turn. */
export type VoiceEvent =
  | { type: "listening"; turn: number } // hold started: start the microphone and tag its audio with `turn`
  | { type: "stopped" } // hold released: stop the microphone, flush, then call endVoiceAudio()
  | { type: "cancelled" } // hold too short or interrupted: stop and discard
  | { type: "transcribing" }
  | { type: "heard"; text: string }
  | { type: "thinking" } // the transcript went to the AI brain; waiting for its first words
  | { type: "answer"; text: string } // the answer so far (grows sentence by sentence), shown as the caption
  | { type: "nothing-heard" }
  // Play this. A reply arrives one sentence at a time: queue each; `last` marks the end of the reply.
  | { type: "speaking"; sampleRate: number; samples: Float32Array; last: boolean }
  | { type: "unavailable"; reason: VoiceUnavailableReason; detail?: string }
  | { type: "status-changed" }; // getVoiceStatus() has a new answer (say, hold mode after Accessibility was granted)

/** How voice is set up on this machine. */
export const VoiceStatusSchema = z.object({
  /** Electron accelerator, e.g. "Alt+Space" (Option + Space on a Mac). */
  accelerator: z.string(),
  /** Whether the OS let us register the shortcut. */
  registered: z.boolean(),
  /** "hold": hold to talk, release to stop. "toggle": press to start, press again to stop (no key-release hook, e.g. without Accessibility permission). */
  mode: z.enum(["hold", "toggle"]),
  /** Whether the Parakeet and Kokoro model files are on disk. */
  models: z.enum(["ready", "missing"]),
});
export type VoiceStatus = z.infer<typeof VoiceStatusSchema>;

/** The agent cannot act yet, so asking (typed or spoken) gets this honest answer instead of a pretend one. */
export const NOT_YET_REPLY = "I can’t do tasks yet. My hands arrive in a later build.";
