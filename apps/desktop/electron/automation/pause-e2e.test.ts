import { describe, expect, test } from "bun:test";
import type { AutomationEvent } from "@desktop-agent/shared";
import { createPauseE2E } from "./pause-e2e";

// The smoke-only fake task must really reach each card state through the real CooperativeControl and agent-core.
const settle = () => Bun.sleep(20);

describe("pause-e2e fake task (test only)", () => {
  test("pauses after step 1; Continue resumes and ends it", async () => {
    const events: AutomationEvent[] = [];
    const e2e = createPauseE2E({ emit: (e) => events.push(e), cancel: undefined, confirm: async () => false });
    e2e.start("pause");
    await settle();
    expect(events).toEqual([{ type: "paused", id: e2e.control.pausedId!, reason: "click", done: ["Set the volume to 20%"], left: ["Set the volume to 40%", "Set the volume to 60%"] }]);
    const id = e2e.control.pausedId!;
    expect((await e2e.control.resume({ id })).accepted).toBe(true);
    expect(events.map((e) => e.type)).toEqual(["paused", "resumed", "ended"]);
    expect(e2e.control.pausedId).toBeNull();
  });

  test("confirm: the click waits for the confirmation and runs only on yes", async () => {
    const asked: string[] = [];
    let yes = false;
    const e2e = createPauseE2E({ emit: () => {}, cancel: undefined, confirm: async (text) => (asked.push(text), yes) });
    e2e.start("confirm");
    await settle();
    expect(asked).toEqual(["Click “Delete” in Test App"]);
    expect(e2e.lastResult()).toBe("declined (clicks: 0)");
    yes = true;
    e2e.start("confirm");
    await settle();
    expect(e2e.lastResult()).toBe("finished (clicks: 1)");
  });

  test("with a question: step 2 is uncertain; Stop ends the task for good", async () => {
    const events: AutomationEvent[] = [];
    const e2e = createPauseE2E({ emit: (e) => events.push(e), cancel: undefined, confirm: async () => false });
    e2e.start("question");
    await settle();
    expect(events[0]).toMatchObject({ type: "paused", question: "Did I set the volume to 40% before you took over?" });
    const id = e2e.control.pausedId!;
    expect(e2e.control.stop({ id }).accepted).toBe(true);
    expect(events.at(-1)).toEqual({ type: "ended", id, say: "Okay, I stopped that task." });
    expect((await e2e.control.resume({ id })).accepted).toBe(false);
  });
});
