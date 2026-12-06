/**
 * When the notch panel is open, kept pure so it is unit-tested; the hook owns the timers.
 * "pinned": the user asked for it (the Dock) or is typing, so leaving does not close it.
 * "hoverBlocked": the user just closed it with the pointer still on the pill, so hover must not
 * reopen it until the pointer leaves.
 */
export type NotchState = { open: boolean; pinned: boolean; hoverBlocked: boolean };

export type NotchEvent =
  | { type: "hoverIntent" } // pointer rested on the pill
  | { type: "leaveIntent" } // pointer stayed away
  | { type: "openRequested" } // the Dock
  | { type: "inputFocused" }
  | { type: "inputBlurred" }
  /** Escape in the page. While a task is paused it does nothing (P2/P3 rule: no stop, no resume, the panel stays). */
  | { type: "escape"; taskPaused: boolean }
  /** The paused card's close control: only hides the panel; the task stays paused. */
  | { type: "closeRequested" };

export const CLOSED: NotchState = { open: false, pinned: false, hoverBlocked: false };

export function notchReducer(state: NotchState, event: NotchEvent): NotchState {
  switch (event.type) {
    case "hoverIntent":
      return state.open || state.hoverBlocked ? state : { open: true, pinned: false, hoverBlocked: false };
    case "leaveIntent":
      return state.pinned ? state : CLOSED;
    case "openRequested":
      return { open: true, pinned: true, hoverBlocked: false };
    case "inputFocused":
      return state.open ? { ...state, pinned: true } : state;
    case "inputBlurred":
      return { ...state, pinned: false };
    case "escape":
      return event.taskPaused ? state : { open: false, pinned: false, hoverBlocked: true };
    case "closeRequested":
      return { open: false, pinned: false, hoverBlocked: true };
  }
}
