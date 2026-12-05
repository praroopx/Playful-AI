/**
 * Pure state machine for the Option + Space (Alt + Space) voice key. No electron or uiohook imports,
 * so it runs under `bun test`. Hold mode: hold to talk, release either key to stop. Toggle mode
 * (no key-release events available): one press starts, the next stops.
 */

/** A hold shorter than this is an accidental tap: cancel instead of stop. */
export const MIN_HOLD_MS = 250;

/**
 * "spent": the app ended the turn (30 s cap, models missing, microphone lost) while the keys are still
 * held; nothing starts again until a key is released, so key auto-repeat cannot open a new turn.
 */
export type HoldState = { kind: "idle" } | { kind: "holding"; since: number } | { kind: "toggled-on" } | { kind: "spent" };

export type HoldInput =
  | { type: "spaceDown"; altHeld: boolean; time: number }
  | { type: "spaceUp"; time: number }
  | { type: "altUp"; time: number }
  | { type: "shortcutPressed"; time: number }
  | { type: "sessionEnded"; time: number } // the app ended the turn, not the keys
  // Hold mode, Secure Input on (a password field has focus): the shortcut fired but the key hook saw no
  // Space press. Only a real Option + Space press fires the shortcut; the Option release still arrives.
  | { type: "shortcutWithoutKey"; time: number };

export type HoldOutput = "start" | "stop" | "cancel" | null;

export const IDLE: HoldState = { kind: "idle" };

export function step(state: HoldState, input: HoldInput): { state: HoldState; output: HoldOutput } {
  switch (input.type) {
    case "spaceDown":
      // Auto-repeat Space downs arrive while holding; only a fresh press from idle counts.
      if (state.kind === "idle" && input.altHeld) return { state: { kind: "holding", since: input.time }, output: "start" };
      break;
    case "spaceUp":
    case "altUp":
      if (state.kind === "spent") return { state: IDLE, output: null };
      if (state.kind === "holding") return { state: IDLE, output: input.time - state.since < MIN_HOLD_MS ? "cancel" : "stop" };
      break;
    case "shortcutPressed":
      if (state.kind === "idle") return { state: { kind: "toggled-on" }, output: "start" };
      if (state.kind === "toggled-on") return { state: IDLE, output: "stop" };
      break;
    case "shortcutWithoutKey":
      if (state.kind === "idle") return { state: { kind: "holding", since: input.time }, output: "start" };
      break;
    case "sessionEnded":
      if (state.kind === "holding") return { state: { kind: "spent" }, output: null };
      if (state.kind === "toggled-on") return { state: IDLE, output: null };
      break;
  }
  return { state, output: null };
}
