import { expect, test } from "bun:test";
import { MICROPHONE_SETTINGS_URL, watchUntil } from "./access";

function fakeTimers() {
  let now = 0;
  const timers = new Map<number, { at: number; every: number; run: () => void }>();
  let next = 1;
  return {
    setInterval: (run: () => void, every: number) => {
      timers.set(next, { at: now + every, every, run });
      return next++;
    },
    clearInterval: (id: number) => void timers.delete(id),
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        now = due[1].at;
        due[1].at += due[1].every;
        due[1].run();
      }
      now = end;
    },
    count: () => timers.size,
  };
}

test("checks every 2 s and stops as soon as the check succeeds", () => {
  const t = fakeTimers();
  let checks = 0;
  watchUntil(() => ++checks === 3, { everyMs: 2000, forMs: 120_000, ...t });
  t.advance(10_000);
  expect(checks).toBe(3);
  expect(t.count()).toBe(0);
});

test("gives up after the time limit", () => {
  const t = fakeTimers();
  let checks = 0;
  watchUntil(() => (checks++, false), { everyMs: 2000, forMs: 120_000, ...t });
  t.advance(300_000);
  expect(checks).toBe(60);
  expect(t.count()).toBe(0);
});

test("a cancelled watch stops checking, so a new one is the only one running", () => {
  const t = fakeTimers();
  const first = watchUntil(() => false, { everyMs: 2000, forMs: 120_000, ...t });
  first.cancel();
  watchUntil(() => false, { everyMs: 2000, forMs: 120_000, ...t });
  expect(t.count()).toBe(1);
});

test("the microphone settings links are fixed per platform, never from the page", () => {
  expect(MICROPHONE_SETTINGS_URL.darwin).toBe("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone");
  expect(MICROPHONE_SETTINGS_URL.win32).toBe("ms-settings:privacy-microphone");
});
