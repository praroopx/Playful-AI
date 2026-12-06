import { describe, expect, test } from "bun:test";
import { CLOSED, notchReducer, type NotchState } from "./notch-state";

const hoverOpen: NotchState = { open: true, pinned: false, hoverBlocked: false };
const pinnedOpen: NotchState = { open: true, pinned: true, hoverBlocked: false };
const closedByUser: NotchState = { open: false, pinned: false, hoverBlocked: true };

describe("notchReducer", () => {
  test("resting the pointer on the pill opens it without pinning", () => {
    expect(notchReducer(CLOSED, { type: "hoverIntent" })).toEqual(hoverOpen);
  });

  test("leaving closes a hover-opened panel", () => {
    expect(notchReducer(hoverOpen, { type: "leaveIntent" })).toEqual(CLOSED);
  });

  test("the Dock opens and pins it, so leaving does not close it", () => {
    const opened = notchReducer(CLOSED, { type: "openRequested" });
    expect(opened).toEqual(pinnedOpen);
    expect(notchReducer(opened, { type: "leaveIntent" })).toEqual(pinnedOpen);
  });

  test("focusing the task box pins an open panel while you type", () => {
    expect(notchReducer(hoverOpen, { type: "inputFocused" })).toEqual(pinnedOpen);
  });

  test("focusing the task box does nothing while closed", () => {
    expect(notchReducer(CLOSED, { type: "inputFocused" })).toEqual(CLOSED);
  });

  test("leaving the task box unpins but keeps the panel open", () => {
    expect(notchReducer(pinnedOpen, { type: "inputBlurred" })).toEqual(hoverOpen);
  });

  test("Escape closes and blocks hover until the pointer leaves", () => {
    expect(notchReducer(pinnedOpen, { type: "escape", taskPaused: false })).toEqual(closedByUser);
  });

  // P4 keeps the P2/P3 rule: while a task is paused, Escape does nothing (no stop, no resume, the panel stays).
  test("Escape does nothing while a task is paused, open or closed", () => {
    expect(notchReducer(pinnedOpen, { type: "escape", taskPaused: true })).toEqual(pinnedOpen);
    expect(notchReducer(hoverOpen, { type: "escape", taskPaused: true })).toEqual(hoverOpen);
    expect(notchReducer(CLOSED, { type: "escape", taskPaused: true })).toEqual(CLOSED);
  });

  test("the paused card's close control only hides the panel, and blocks hover until the pointer leaves", () => {
    expect(notchReducer(pinnedOpen, { type: "closeRequested" })).toEqual(closedByUser);
    expect(notchReducer(hoverOpen, { type: "closeRequested" })).toEqual(closedByUser);
  });

  test("hover does not reopen a panel the user just closed; leaving clears that", () => {
    expect(notchReducer(closedByUser, { type: "hoverIntent" })).toEqual(closedByUser);
    const afterLeave = notchReducer(closedByUser, { type: "leaveIntent" });
    expect(afterLeave).toEqual(CLOSED);
    expect(notchReducer(afterLeave, { type: "hoverIntent" })).toEqual(hoverOpen);
  });

  test("the Dock still opens a panel the user just closed", () => {
    expect(notchReducer(closedByUser, { type: "openRequested" })).toEqual(pinnedOpen);
  });
});
