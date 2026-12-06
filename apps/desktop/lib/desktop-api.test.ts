import { describe, expect, test } from "bun:test";
import { getDesktopApi } from "./desktop-api";
import { automationReducer, IDLE, type AutomationView } from "./automation-state";
import { fakeAutomation, fakeDesktopApi, SAMPLE_TASK_ID } from "./fake-desktop-api";

const fakeApi = fakeDesktopApi();

describe("getDesktopApi", () => {
  test("returns the bridge when the preload exposed one", () => {
    expect(getDesktopApi({ api: fakeApi })).toBe(fakeApi);
  });

  test("returns null in a plain browser with no bridge", () => {
    expect(getDesktopApi({})).toBeNull();
  });

  test("returns null during prerender, when there is no window", () => {
    expect(getDesktopApi(undefined)).toBeNull();
  });
});

describe("fakeAutomation (P4): a paused task through the fake bridge, in main's order", () => {
  const follow = (fake: ReturnType<typeof fakeAutomation>) => {
    let view: AutomationView = IDLE;
    fake.api.onAutomationEvent((event) => (view = automationReducer(view, { type: "event", event, now: 0 })));
    return () => view;
  };

  test("pause, Continue: resumed then ended; the page sent only the id", async () => {
    const fake = fakeAutomation();
    const view = follow(fake);
    fake.pause();
    expect(view()).toMatchObject({ kind: "paused", task: { id: SAMPLE_TASK_ID } });
    expect(await fake.api.resumeAutomation({ id: SAMPLE_TASK_ID })).toEqual({ accepted: true });
    expect(view()).toEqual({ kind: "said", text: "Done." });
    expect(fake.sent).toEqual([{ id: SAMPLE_TASK_ID }]);
  });

  test("with a question; Stop ends it, and a second answer is refused", async () => {
    const fake = fakeAutomation({ question: "Did I set the volume to 40% before you took over?" });
    const view = follow(fake);
    fake.pause();
    expect(view()).toMatchObject({ kind: "paused", task: { question: "Did I set the volume to 40% before you took over?" } });
    expect(await fake.api.stopAutomation({ id: SAMPLE_TASK_ID })).toEqual({ accepted: true });
    expect(view()).toEqual({ kind: "said", text: "Okay, I stopped that task." });
    expect(await fake.api.resumeAutomation({ id: SAMPLE_TASK_ID, uncertain: "redo" })).toEqual({ accepted: false });
  });
});
