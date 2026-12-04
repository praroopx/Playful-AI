/**
 * When the notch panel is open, kept pure so it is unit-tested; the hook owns the timers.
 * "pinned": the user asked for it (shortcut) or is typing, so leaving does not close it.
 * "hoverBlocked": the user just closed it with the pointer still on the pill, so hover must not
 * reopen it until the pointer leaves.
 */
export type NotchState = { open: boolean; pinned: boolean; hoverBlocked: boolean };

export type NotchEvent =
  | { type: "hoverIntent" } // pointer rested on the pill
  | { type: "leaveIntent" } // pointer stayed away
  | { type: "openRequested" } // global shortcut or Dock
  | { type: "inputFocused" }
  | { type: "inputBlurred" }
  | { type: "escape" };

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
      return { open: false, pinned: false, hoverBlocked: true };
  }
}
