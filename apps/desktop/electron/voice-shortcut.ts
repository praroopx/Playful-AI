import type { VoiceShortcut } from "@desktop-agent/shared";
import { app, globalShortcut } from "electron";

/**
 * The global shortcut for voice control. Voice itself is not built yet: today the shortcut opens
 * the panel with the task box focused. Not user-changeable yet (decided 2026-12-05: comes with voice).
 */
export const VOICE_SHORTCUT = "Alt+Space"; // Option + Space on a Mac

/** Registers the shortcut; `registered` is false when another app already owns it. */
export function registerVoiceShortcut(onPress: () => void): VoiceShortcut {
  const registered = globalShortcut.register(VOICE_SHORTCUT, onPress);
  if (!registered) console.warn(`voice shortcut ${VOICE_SHORTCUT} is taken by another app`);
  app.on("will-quit", () => globalShortcut.unregister(VOICE_SHORTCUT));
  return { accelerator: VOICE_SHORTCUT, registered };
}
