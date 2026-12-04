/**
 * Every IPC channel name lives here so main, preload and renderer can't drift apart.
 * Kept free of zod so the sandboxed preload can import it without bundling a validator.
 */
export const IPC_CHANNELS = {
  getAppInfo: "app:get-info",
  /** renderer → main: the voice shortcut and whether the OS let us register it. */
  getVoiceShortcut: "shortcut:get-voice",
  /** renderer → main: grow (true) or shrink (false) the notch window. */
  setNotchOpen: "notch:set-open",
  /** main → renderer: the shortcut or the Dock asked the panel to open with the task box focused. */
  notchOpenRequested: "notch:open-requested",
} as const;
