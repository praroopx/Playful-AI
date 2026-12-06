import type { AutomationAnswer, AutomationConfirm, AutomationEvent, AutomationResume, AutomationStop } from "./automation";
import { z } from "./zod";
import type { AskResult, BrainStatus } from "./brain";
import type { VoiceAccessRequest, VoiceEvent, VoiceStatus } from "./voice";

export { IPC_CHANNELS } from "./channels";

export const AppInfoSchema = z.object({
  name: z.string(),
  version: z.string(),
  platform: z.enum(["darwin", "win32", "linux"]),
  electron: z.string(),
});

export type AppInfo = z.infer<typeof AppInfoSchema>;

/**
 * Input of setNotchMode: one of four named sizes, never a size, so the renderer can't move or resize the window freely.
 * "paused" (the paused-task card, P4) is granted by main only while a task is actually paused.
 */
export const NotchModeSchema = z.enum(["closed", "caption", "open", "paused"]);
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
  /** Sends one chunk of 16 kHz mono microphone audio for `turn` (see VoiceAudioChunkSchema). */
  sendVoiceAudio(turn: number, chunk: Float32Array): void;
  /** Tells main the microphone stopped and all of `turn`'s audio was sent; main then transcribes. */
  endVoiceAudio(turn: number): Promise<void>;
  /** The renderer could not capture `turn` (microphone lost or refused): main ends the turn and resets the key. */
  cancelVoice(turn: number): Promise<void>;
  /** Opens macOS's Accessibility prompt (hold-to-talk) or the microphone privacy settings. */
  requestVoiceAccess(request: VoiceAccessRequest): Promise<void>;
  /** Whether the AI brain has a key (never the key itself). */
  getBrainStatus(): Promise<BrainStatus>;
  /** Saves a Groq key, encrypted with the OS keychain; rejects anything else. */
  setBrainKey(key: string): Promise<BrainStatus>;
  /** Deletes the saved key. */
  clearBrainKey(): Promise<BrainStatus>;
  /** Sends a typed task to the AI brain; the answer is shown, not spoken. */
  ask(task: string): Promise<AskResult>;
  /** Cooperative Control: calls `listener` when a task pauses (the user took over), resumes or ends; returns an unsubscribe. */
  onAutomationEvent(listener: (event: AutomationEvent) => void): () => void;
  /** Continue the paused task with this id (only main decides; a stale id is refused). */
  resumeAutomation(request: AutomationResume): Promise<AutomationAnswer>;
  /** Stop the paused task with this id, for good. */
  stopAutomation(request: AutomationStop): Promise<AutomationAnswer>;
  /** R5: answer the pending confirmation with this id (yes only from Return in the open panel). */
  confirmAutomation(request: AutomationConfirm): Promise<AutomationAnswer>;
};

/** Validates data arriving over IPC; the renderer is untrusted, so main calls this before any handler logic. */
export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new Error(`Invalid IPC input: ${z.prettifyError(result.error)}`);
  }
  return result.data;
}
