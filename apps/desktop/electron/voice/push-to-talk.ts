import electron from "electron"; // default import: resolved lazily, so Bun tests can load this file
import { type HoldInput, type HoldState, IDLE, step } from "./hold-state";

const ACCELERATOR = "Alt+Space"; // Option + Space on a Mac
/** How far apart the shortcut and the hook's own Space press may land and still be one press (measured: 3 ms). */
const MATCH_MS = 100;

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
  readonly mode: "hold" | "toggle";
  /** The app ended the turn (30 s cap, models missing, microphone lost): free the key. */
  sessionEnded(): void;
  /**
   * Re-checks Accessibility and switches between hold and toggle; true when the mode changed. Does
   * nothing while the answer is unchanged, so a turn in progress is never reset. `force` (after sleep or
   * unlock) always re-creates the hook and frees the key, because a release during sleep is lost.
   */
  restart(options?: { force?: boolean }): boolean;
  /** Opens macOS's Accessibility prompt (only from an explicit user action); returns whether already trusted. */
  requestAccess(): boolean;
  dispose(): void;
}

type KeyEvent = { keycode: number; altKey: boolean };
type KeyListener = (event: KeyEvent) => void;

/** Everything from Electron and uiohook this module touches, so tests can fake it. */
export type PushToTalkDeps = {
  platform: NodeJS.Platform;
  keys: { Space: number; Alt: number; AltRight: number };
  now(): number;
  /** setTimeout, injectable for tests. */
  later(run: () => void, ms: number): void;
  /** systemPreferences.isTrustedAccessibilityClient; `true` opens macOS's prompt. */
  isTrusted(prompt: boolean): boolean;
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
  hook: {
    on(event: "keydown" | "keyup", listener: KeyListener): void;
    off(event: "keydown" | "keyup", listener: KeyListener): void;
    start(): void;
    stop(): void;
  };
  /** Runs `listener` when the app quits; returns a function that removes it. */
  onQuit(listener: () => void): () => void;
};

function electronDeps(): PushToTalkDeps {
  // Loaded here, not at the top, so Bun tests never load Electron or the native hook.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { uIOhook, UiohookKey } = require("uiohook-napi") as typeof import("uiohook-napi");
  const { app, globalShortcut, systemPreferences } = electron;
  return {
    platform: process.platform,
    keys: { Space: UiohookKey.Space, Alt: UiohookKey.Alt, AltRight: UiohookKey.AltRight },
    now: Date.now,
    later: (run, ms) => void setTimeout(run, ms),
    isTrusted: (prompt) => process.platform !== "darwin" || systemPreferences.isTrustedAccessibilityClient(prompt),
    register: (accelerator, callback) => globalShortcut.register(accelerator, callback),
    unregister: (accelerator) => globalShortcut.unregister(accelerator),
    hook: uIOhook as unknown as PushToTalkDeps["hook"],
    onQuit: (listener) => {
      app.on("will-quit", listener);
      return () => app.off("will-quit", listener);
    },
  };
}

/** Option + Space hold-to-talk with real Electron and uiohook. */
export function startPushToTalk(handlers: PushToTalkHandlers): PushToTalk {
  return createPushToTalk(handlers, electronDeps());
}

/**
 * Option + Space hold-to-talk. The global shortcut is always registered so the keystroke never reaches
 * the frontmost app (a Mac would type a non-breaking space). Key-release comes from the uiohook global
 * hook, which on macOS needs Accessibility; without it (or if the hook fails) this falls back to toggle.
 */
export function createPushToTalk(handlers: PushToTalkHandlers, deps: PushToTalkDeps): PushToTalk {
  let state: HoldState = IDLE;
  const feed = (input: HoldInput) => {
    const next = step(state, input);
    state = next.state;
    if (next.output === "start") handlers.onStart();
    else if (next.output === "stop") handlers.onStop();
    else if (next.output === "cancel") handlers.onCancel();
  };

  let lastSpaceDown = -Infinity;
  const onKeyDown: KeyListener = (e) => {
    if (e.keycode !== deps.keys.Space) return;
    lastSpaceDown = deps.now();
    feed({ type: "spaceDown", altHeld: e.altKey, time: lastSpaceDown });
  };
  let lastAltUp = -Infinity;
  const onKeyUp: KeyListener = (e) => {
    if (e.keycode === deps.keys.Space) feed({ type: "spaceUp", time: deps.now() });
    else if (e.keycode === deps.keys.Alt || e.keycode === deps.keys.AltRight) {
      lastAltUp = deps.now();
      feed({ type: "altUp", time: lastAltUp });
    }
  };

  let hooked = false;
  const startHook = (): boolean => {
    // Never pass true here: that opens macOS's Accessibility prompt. See requestAccess().
    if (deps.platform === "darwin" && !deps.isTrusted(false)) return false;
    try {
      deps.hook.on("keydown", onKeyDown);
      deps.hook.on("keyup", onKeyUp);
      deps.hook.start();
      return (hooked = true);
    } catch (error) {
      console.warn("uiohook failed to start; voice key falls back to toggle mode", error);
      deps.hook.off("keydown", onKeyDown);
      deps.hook.off("keyup", onKeyUp);
      return false;
    }
  };
  const stopHook = () => {
    if (!hooked) return;
    hooked = false;
    deps.hook.off("keydown", onKeyDown);
    deps.hook.off("keyup", onKeyUp);
    deps.hook.stop();
  };

  startHook();
  // In hold mode the shortcut swallows the keystroke and uiohook drives the state, except under macOS
  // Secure Input (a password field has focus): the hook then misses Space but the shortcut still fires and
  // the Option release still arrives (measured 2026-12-05), so the shortcut alone starts the hold.
  const registered = deps.register(ACCELERATOR, () => {
    if (!hooked) return feed({ type: "shortcutPressed", time: deps.now() });
    const firedAt = deps.now();
    deps.later(() => {
      if (!hooked || lastSpaceDown >= firedAt - MATCH_MS) return; // the hook saw this press
      if (lastAltUp >= firedAt) return; // a tap, already released: starting now would record with no key held
      console.warn("voice key: the shortcut fired without a key event (Secure Input?); holding until Option is released");
      feed({ type: "shortcutWithoutKey", time: deps.now() });
    }, MATCH_MS);
  });
  if (!registered) console.warn(`voice shortcut ${ACCELERATOR} is taken by another app`);

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    removeQuit();
    if (registered) deps.unregister(ACCELERATOR);
    stopHook();
  };
  const removeQuit = deps.onQuit(dispose);

  return {
    accelerator: ACCELERATOR,
    registered,
    get mode() {
      return hooked ? "hold" : "toggle";
    },
    sessionEnded: () => feed({ type: "sessionEnded", time: deps.now() }),
    restart: ({ force = false } = {}) => {
      if (disposed) return false;
      const was = hooked;
      const canHook = deps.platform !== "darwin" || deps.isTrusted(false);
      if (!force && canHook === was) return false;
      stopHook();
      state = IDLE;
      return startHook() !== was;
    },
    requestAccess: () => deps.isTrusted(true),
    dispose,
  };
}
