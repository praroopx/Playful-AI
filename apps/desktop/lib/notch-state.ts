/**
 * When the notch panel is open, kept pure so it is unit-tested; the hook owns the timers.
 * "pinned": the user asked for it (the Dock) or is typing, so leaving does not close it.
 * "hoverBlocked": the user just closed it with the pointer still on the pill, so hover must not
 * reopen it until the pointer leaves.
 * "confirming": a sensitive step waits on the person (R5); the panel holds open and pinned, and nothing but
 * confirmClosed changes it (Escape answers the card instead of closing the panel).
 */
export type NotchState = { open: boolean; pinned: boolean; hoverBlocked: boolean; confirming: boolean };

export type NotchEvent =
  | { type: "hoverIntent" } // pointer rested on the pill
  | { type: "leaveIntent" } // pointer stayed away
  | { type: "openRequested" } // the Dock
  | { type: "inputFocused" }
  | { type: "inputBlurred" }
  /** Escape in the page. While a task is paused it does nothing (P2/P3 rule: no stop, no resume, the panel stays). */
  | { type: "escape"; taskPaused: boolean }
  /** The paused card's close control: only hides the panel; the task stays paused. */
  | { type: "closeRequested" }
  /** R5: a confirmation arrived; the panel opens and stays open until it is over. */
  | { type: "confirmOpened" }
  /** R5: the confirmation is over; the panel stays open but unpinned, so leaving closes it as usual. */
  | { type: "confirmClosed" };

export const CLOSED: NotchState = { open: false, pinned: false, hoverBlocked: false, confirming: false };

export function notchReducer(state: NotchState, event: NotchEvent): NotchState {
  if (state.confirming) return event.type === "confirmClosed" ? { ...state, pinned: false, confirming: false } : state;
  switch (event.type) {
    case "hoverIntent":
      return state.open || state.hoverBlocked ? state : { ...CLOSED, open: true };
    case "leaveIntent":
      return state.pinned ? state : CLOSED;
    case "openRequested":
      return { ...CLOSED, open: true, pinned: true };
    case "inputFocused":
      return state.open ? { ...state, pinned: true } : state;
    case "inputBlurred":
      return { ...state, pinned: false };
    case "escape":
      return event.taskPaused ? state : { ...CLOSED, hoverBlocked: true };
    case "closeRequested":
      return { ...CLOSED, hoverBlocked: true };
    case "confirmOpened":
      return { open: true, pinned: true, hoverBlocked: false, confirming: true };
    case "confirmClosed":
      return state;
  }
}
