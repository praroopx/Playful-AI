import { expect, test } from "bun:test";
import { createEscapeKey } from "./escape";

function fakes(registers = true) {
  const calls: string[] = [];
  let handler: (() => void) | null = null;
  let pressed = 0;
  const escape = createEscapeKey({
    register: (accelerator, callback) => {
      calls.push(`register ${accelerator}`);
      handler = callback;
      return registers;
    },
    unregister: (accelerator) => calls.push(`unregister ${accelerator}`),
    onEscape: () => pressed++,
  });
  return { escape, calls, press: () => handler?.(), pressed: () => pressed };
}

test("Escape is claimed only while voice is busy, then given back to other apps", () => {
  const f = fakes();
  f.escape.setBusy(true);
  f.escape.setBusy(true); // no double registration
  f.press();
  f.escape.setBusy(false);
  f.escape.setBusy(false);
  expect(f.calls).toEqual(["register Escape", "unregister Escape"]);
  expect(f.pressed()).toBe(1);
});

test("if another app owns Escape, nothing is unregistered later", () => {
  const f = fakes(false);
  f.escape.setBusy(true);
  f.escape.setBusy(false);
  expect(f.calls).toEqual(["register Escape"]);
});

test("dispose gives Escape back", () => {
  const f = fakes();
  f.escape.setBusy(true);
  f.escape.dispose();
  expect(f.calls).toEqual(["register Escape", "unregister Escape"]);
});
