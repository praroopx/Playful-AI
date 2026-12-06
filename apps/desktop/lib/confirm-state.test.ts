import { describe, expect, test } from "bun:test";
import { confirmKey, confirmReducer, NONE, type ConfirmKey, type ConfirmState } from "./confirm-state";

const ID = "6f1c2a4e-8b3d-4e5f-9a1b-2c3d4e5f6a7b";
const OTHER = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const asking: ConfirmState = { kind: "asking", id: ID, text: "Click “Delete” in Mail", sending: false };

describe("confirmReducer", () => {
  test("a confirm event shows the card with main's id and text only", () => {
    expect(confirmReducer(NONE, { type: "event", event: { type: "confirm", id: ID, text: "Click “Delete” in Mail" } })).toEqual(asking);
  });

  test("answering disables the controls until main closes it", () => {
    const sent = confirmReducer(asking, { type: "sent", id: ID });
    expect(sent).toEqual({ ...asking, sending: true });
    expect(confirmReducer(sent, { type: "event", event: { type: "confirm-closed", id: ID } })).toEqual(NONE);
  });

  test("confirm-closed for another id, or other events, leave the card", () => {
    expect(confirmReducer(asking, { type: "event", event: { type: "confirm-closed", id: OTHER } })).toBe(asking);
    expect(confirmReducer(asking, { type: "event", event: { type: "resumed", id: ID } })).toBe(asking);
    expect(confirmReducer(asking, { type: "sent", id: OTHER })).toBe(asking);
  });

  test("a refused or failed answer ends the card (never a yes)", () => {
    expect(confirmReducer({ ...asking, sending: true }, { type: "refused", id: ID })).toEqual(NONE);
    expect(confirmReducer(asking, { type: "refused", id: OTHER })).toBe(asking);
  });

  test("a new confirmation replaces an older one", () => {
    const next = confirmReducer({ ...asking, sending: true }, { type: "event", event: { type: "confirm", id: OTHER, text: "Type in Notes" } });
    expect(next).toEqual({ kind: "asking", id: OTHER, text: "Type in Notes", sending: false });
  });
});

describe("confirmKey", () => {
  const key = (k: Partial<ConfirmKey>): ConfirmKey => ({ key: "Enter", repeat: false, isComposing: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...k });

  test("only a plain, fresh Return says yes", () => {
    expect(confirmKey(key({}), false)).toBe(true);
    expect(confirmKey(key({ repeat: true }), false)).toBeNull();
    expect(confirmKey(key({ isComposing: true }), false)).toBeNull();
    expect(confirmKey(key({ metaKey: true }), false)).toBeNull();
    expect(confirmKey(key({ shiftKey: true }), false)).toBeNull();
    expect(confirmKey(key({}), true)).toBeNull();
  });

  test("Escape says no, even on a control; other keys say nothing", () => {
    expect(confirmKey(key({ key: "Escape" }), false)).toBe(false);
    expect(confirmKey(key({ key: "Escape" }), true)).toBe(false);
    expect(confirmKey(key({ key: " " }), false)).toBeNull();
    expect(confirmKey(key({ key: "y" }), false)).toBeNull();
  });
});
