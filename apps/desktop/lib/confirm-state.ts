import type { AutomationEvent } from "@desktop-agent/shared";

/**
 * The confirmation a sensitive step waits on (R5), kept pure so it is unit-tested; use-confirm owns the subscription.
 * The page holds only main's id and text. It changes only on main's word (confirm, confirm-closed, or a refused
 * answer); nothing here answers by itself, and there is no timer (main times the confirmation out).
 */
export type ConfirmState =
  | { kind: "none" }
  /** sending: the person answered; the controls wait for main's confirm-closed. */
  | { kind: "asking"; id: string; text: string; sending: boolean };

export type ConfirmAction =
  | { type: "event"; event: AutomationEvent }
  | { type: "sent"; id: string }
  /** Main did not take the answer (a stale id) or the call failed: the confirmation is over for the page. */
  | { type: "refused"; id: string };

export const NONE: ConfirmState = { kind: "none" };

const asks = (state: ConfirmState, id: string) => state.kind === "asking" && state.id === id;

export function confirmReducer(state: ConfirmState, action: ConfirmAction): ConfirmState {
  switch (action.type) {
    case "event": {
      const e = action.event;
      if (e.type === "confirm") return { kind: "asking", id: e.id, text: e.text, sending: false };
      return e.type === "confirm-closed" && asks(state, e.id) ? NONE : state;
    }
    case "sent":
      return state.kind === "asking" && asks(state, action.id) ? { ...state, sending: true } : state;
    case "refused":
      return asks(state, action.id) ? NONE : state;
  }
}

/** The parts of a keydown the card reads. */
export type ConfirmKey = Pick<KeyboardEvent, "key" | "repeat" | "isComposing" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;

/**
 * What a key says while the card is shown (`onControl`: the key went to a focused button or field): a plain, fresh Return is yes; Escape is no; anything else nothing.
 * A held (repeating) Return, a chord, an IME composition, or Return on a focused control (Cancel) is never yes.
 */
export function confirmKey(e: ConfirmKey, onControl: boolean): boolean | null {
  if (e.key === "Escape") return false;
  if (e.key !== "Enter" || e.repeat || e.isComposing || onControl) return null;
  return e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ? null : true;
}
