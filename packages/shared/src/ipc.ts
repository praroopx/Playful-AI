import { z } from "zod";

export { IPC_CHANNELS } from "./channels";

export const AppInfoSchema = z.object({
  name: z.string(),
  version: z.string(),
  platform: z.enum(["darwin", "win32", "linux"]),
  electron: z.string(),
});

export type AppInfo = z.infer<typeof AppInfoSchema>;

/** Input of setNotchOpen: only open or closed, never a size, so the renderer can't move or resize the window freely. */
export const NotchOpenSchema = z.boolean();

/** The global voice shortcut (an Electron accelerator such as "Alt+Space") and whether the OS let us register it. */
export const VoiceShortcutSchema = z.object({
  accelerator: z.string(),
  registered: z.boolean(),
});
export type VoiceShortcut = z.infer<typeof VoiceShortcutSchema>;

/** The API the preload exposes to the renderer as `window.api`. */
export type DesktopApi = {
  getAppInfo(): Promise<AppInfo>;
  getVoiceShortcut(): Promise<VoiceShortcut>;
  setNotchOpen(open: boolean): Promise<void>;
  /** Calls `listener` when the shortcut or the Dock asks the panel to open; returns an unsubscribe. */
  onNotchOpenRequested(listener: () => void): () => void;
};

/** Validates data arriving over IPC; the renderer is untrusted, so main calls this before any handler logic. */
export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new Error(`Invalid IPC input: ${z.prettifyError(result.error)}`);
  }
  return result.data;
}
