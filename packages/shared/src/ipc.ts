import { z } from "zod";
import type { VoiceEvent, VoiceStatus } from "./voice";

export { IPC_CHANNELS } from "./channels";

export const AppInfoSchema = z.object({
  name: z.string(),
  version: z.string(),
  platform: z.enum(["darwin", "win32", "linux"]),
  electron: z.string(),
});

export type AppInfo = z.infer<typeof AppInfoSchema>;

/** Input of setNotchMode: one of three named sizes, never a size, so the renderer can't move or resize the window freely. */
export const NotchModeSchema = z.enum(["closed", "caption", "open"]);
export type NotchMode = z.infer<typeof NotchModeSchema>;

/** The API the preload exposes to the renderer as `window.api`. */
export type DesktopApi = {
  getAppInfo(): Promise<AppInfo>;
  getVoiceStatus(): Promise<VoiceStatus>;
  setNotchMode(mode: NotchMode): Promise<void>;
  /** Calls `listener` when the Dock asks the panel to open; returns an unsubscribe. */
  onNotchOpenRequested(listener: () => void): () => void;
  /** Calls `listener` with each voice event (hold-to-talk turn); returns an unsubscribe. */
  onVoiceEvent(listener: (event: VoiceEvent) => void): () => void;
  /** Sends one chunk of 16 kHz mono microphone audio (see VoiceAudioChunkSchema). */
  sendVoiceAudio(chunk: Float32Array): void;
  /** Tells main the microphone stopped and all audio was sent; main then transcribes. */
  endVoiceAudio(): Promise<void>;
};

/** Validates data arriving over IPC; the renderer is untrusted, so main calls this before any handler logic. */
export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new Error(`Invalid IPC input: ${z.prettifyError(result.error)}`);
  }
  return result.data;
}
