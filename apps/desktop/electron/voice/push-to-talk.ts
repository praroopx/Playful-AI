import { app, globalShortcut, systemPreferences } from "electron";
import { type UiohookKeyboardEvent, UiohookKey, uIOhook } from "uiohook-napi";
import { type HoldInput, type HoldState, IDLE, step } from "./hold-state";

const ACCELERATOR = "Alt+Space"; // Option + Space on a Mac

export interface PushToTalkHandlers {
  onStart(): void;
  onStop(): void;
  onCancel(): void;
}

export interface PushToTalk {
  accelerator: typeof ACCELERATOR;
  /** False when another app already owns Alt+Space. */
  registered: boolean;
  /** "hold" needs key-release events from uiohook; "toggle" is the fallback (press to start, press to stop). */
  mode: "hold" | "toggle";
  dispose(): void;
}

/**
 * Option + Space hold-to-talk. The global shortcut is always registered so the keystroke never reaches
 * the frontmost app (a Mac would type a non-breaking space). Key-release comes from the uiohook global
 * hook, which on macOS needs Accessibility; without it (or if the hook fails) this falls back to toggle.
 */
export function startPushToTalk(handlers: PushToTalkHandlers): PushToTalk {
  let state: HoldState = IDLE;
  const feed = (input: HoldInput) => {
    const next = step(state, input);
    state = next.state;
    if (next.output === "start") handlers.onStart();
    else if (next.output === "stop") handlers.onStop();
    else if (next.output === "cancel") handlers.onCancel();
  };

  const onKeyDown = (e: UiohookKeyboardEvent) => {
    if (e.keycode === UiohookKey.Space) feed({ type: "spaceDown", altHeld: e.altKey, time: Date.now() });
  };
  const onKeyUp = (e: UiohookKeyboardEvent) => {
    if (e.keycode === UiohookKey.Space) feed({ type: "spaceUp", time: Date.now() });
    else if (e.keycode === UiohookKey.Alt || e.keycode === UiohookKey.AltRight) feed({ type: "altUp", time: Date.now() });
  };

  let mode: PushToTalk["mode"] = "toggle";
  // Never pass true here: that opens macOS's Accessibility prompt. See requestAccessibility().
  if (process.platform !== "darwin" || systemPreferences.isTrustedAccessibilityClient(false)) {
    try {
      uIOhook.on("keydown", onKeyDown);
      uIOhook.on("keyup", onKeyUp);
      uIOhook.start();
      mode = "hold";
    } catch (error) {
      console.warn("uiohook failed to start; voice key falls back to toggle mode", error);
      uIOhook.off("keydown", onKeyDown);
      uIOhook.off("keyup", onKeyUp);
    }
  }

  // In hold mode the shortcut only swallows the keystroke; uiohook drives the state.
  const registered = globalShortcut.register(ACCELERATOR, () => {
    if (mode === "toggle") feed({ type: "shortcutPressed", time: Date.now() });
  });
  if (!registered) console.warn(`voice shortcut ${ACCELERATOR} is taken by another app`);

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    app.off("will-quit", dispose);
    if (registered) globalShortcut.unregister(ACCELERATOR);
    if (mode === "hold") {
      uIOhook.off("keydown", onKeyDown);
      uIOhook.off("keyup", onKeyUp);
      uIOhook.stop();
    }
  };
  app.on("will-quit", dispose);

  return { accelerator: ACCELERATOR, registered, mode, dispose };
}

/**
 * Opens macOS's Accessibility prompt (needed for hold mode). Call only from an explicit user action.
 * Returns whether the app is already trusted; a grant takes effect after startPushToTalk is called again.
 */
export function requestAccessibility(): boolean {
  return process.platform !== "darwin" || systemPreferences.isTrustedAccessibilityClient(true);
}
