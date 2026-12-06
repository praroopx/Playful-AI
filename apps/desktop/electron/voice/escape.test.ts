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

test("several owners share Escape (voice and a resumed automation run): held while any claims it, every owner hears it", () => {
  const f = fakes();
  let automation = 0;
  const release = f.escape.claim("automation", () => automation++);
  f.escape.setBusy(true); // voice too: no second registration
  f.press();
  expect([f.pressed(), automation]).toEqual([1, 1]);
  f.escape.setBusy(false); // voice done, automation still holds it
  expect(f.calls).toEqual(["register Escape"]);
  f.press();
  expect([f.pressed(), automation]).toEqual([1, 2]);
  release();
  release(); // releasing twice is harmless
  expect(f.calls).toEqual(["register Escape", "unregister Escape"]);
});

test("a stale release cannot drop a newer claim by the same owner", () => {
  const f = fakes();
  const first = f.escape.claim("automation", () => {});
  let second = 0;
  f.escape.claim("automation", () => second++);
  first();
  f.press();
  expect(second).toBe(1);
  expect(f.calls).toEqual(["register Escape"]);
});
