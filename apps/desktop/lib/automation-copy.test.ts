import { describe, expect, test } from "bun:test";
import { PAUSE_EXPIRY_MS } from "@desktop-agent/agent-core";
import { ACTIVITY_KINDS } from "@desktop-agent/shared";
import { PAUSE_KEPT_MS, pausedAnnouncement, pausedCaption, reasonSentence, stepRows, untilLabel } from "./automation-copy";

describe("paused copy", () => {
  test("every activity kind has a sentence, and none names what was clicked or typed", () => {
    for (const kind of ACTIVITY_KINDS) {
      expect(reasonSentence(kind)).toMatch(/^[A-Z].*, so I paused\.$/);
      expect(pausedCaption(kind)).toMatch(/^Paused\. [A-Z].*\.$/);
    }
    expect(reasonSentence("click")).toBe("You clicked, so I paused.");
    expect(pausedCaption("click")).toBe("Paused. You clicked.");
    expect(reasonSentence("secure-input")).toBe("A password field is active, so I paused.");
    expect(reasonSentence("monitor-lost")).toBe("I lost track of the screen, so I paused.");
  });

  test("the page keeps the same 10 minutes as agent-core's checkpoint", () => {
    expect(PAUSE_KEPT_MS).toBe(PAUSE_EXPIRY_MS);
  });

  test("the expiry is a fixed clock time, not a countdown", () => {
    const at = Date.UTC(2026, 11, 6, 14, 32);
    expect(untilLabel(at, { locale: "en-GB", timeZone: "UTC" })).toBe("until 14:32");
  });

  test("the screen reader hears the whole state and where the controls are", () => {
    expect(pausedAnnouncement({ reason: "click", done: ["a", "b"], left: ["c", "d", "e"] })).toBe("Task paused. You clicked, so I paused. 2 done, 3 left. Continue and Stop are in the panel.");
    expect(pausedAnnouncement({ reason: "key", done: [], left: ["c"], question: "Did I click “Send” before you took over?" })).toBe(
      "Task paused. You typed, so I paused. 0 done, 1 left. Did I click “Send” before you took over? Answer and Stop are in the panel.",
    );
  });
});

describe("stepRows: at most 4 rows, the most recent done and the next ones", () => {
  const done = ["d1", "d2", "d3", "d4"];
  const left = ["l1", "l2", "l3", "l4", "l5"];

  test("2 done and 2 next, with counts for the hidden ones", () => {
    expect(stepRows(done, left, false)).toEqual({ done: ["d3", "d4"], earlier: 2, next: ["l1", "l2"], more: 3 });
  });

  test("a question (two lines) leaves room for the last done and the next step only", () => {
    expect(stepRows(done, left, true)).toEqual({ done: ["d4"], earlier: 3, next: ["l1"], more: 4 });
  });

  test("short lists show everything", () => {
    expect(stepRows([], ["l1"], false)).toEqual({ done: [], earlier: 0, next: ["l1"], more: 0 });
    expect(stepRows(["d1"], [], false)).toEqual({ done: ["d1"], earlier: 0, next: [], more: 0 });
  });

  test("the largest event (20 + 20) still fits in 4 rows", () => {
    const many = (p: string) => Array.from({ length: 20 }, (_, i) => `${p}${i}`);
    const rows = stepRows(many("d"), many("l"), false);
    expect(rows.done.length + rows.next.length).toBe(4);
    expect(rows.earlier + rows.done.length).toBe(20);
    expect(rows.more + rows.next.length).toBe(20);
  });
});
