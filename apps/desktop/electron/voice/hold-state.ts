/**
 * Pure state machine for the Option + Space (Alt + Space) voice key. No electron or uiohook imports,
 * so it runs under `bun test`. Hold mode: hold to talk, release either key to stop. Toggle mode
 * (no key-release events available): one press starts, the next stops.
 */

/** A hold shorter than this is an accidental tap: cancel instead of stop. */
export const MIN_HOLD_MS = 250;

export type HoldState = { kind: "idle" } | { kind: "holding"; since: number } | { kind: "toggled-on" };

export type HoldInput =
  | { type: "spaceDown"; altHeld: boolean; time: number }
  | { type: "spaceUp"; time: number }
  | { type: "altUp"; time: number }
  | { type: "shortcutPressed"; time: number };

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
      if (state.kind === "holding") return { state: IDLE, output: input.time - state.since < MIN_HOLD_MS ? "cancel" : "stop" };
      break;
    case "shortcutPressed":
      if (state.kind === "idle") return { state: { kind: "toggled-on" }, output: "start" };
      if (state.kind === "toggled-on") return { state: IDLE, output: "stop" };
      break;
  }
  return { state, output: null };
}
