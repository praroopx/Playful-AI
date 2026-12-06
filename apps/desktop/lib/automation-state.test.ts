import { describe, expect, test } from "bun:test";
import type { AutomationEvent } from "@desktop-agent/shared";
import { automationReducer, IDLE, type AutomationView } from "./automation-state";

const ID = "6f1c0a52-3d1e-4b8a-9f00-1c2d3e4f5a6b";
const OTHER = "0b7f9a10-8c2d-4e3f-a1b2-c3d4e5f6a7b8";
const NOW = 1_000_000;
const paused = (over: Partial<Extract<AutomationEvent, { type: "paused" }>> = {}): AutomationEvent => ({
  type: "paused",
  id: ID,
  reason: "click",
  done: ["Open Mail"],
  left: ["Click “Send” in Mail"],
  ...over,
});
const step = (view: AutomationView, ...actions: Parameters<typeof automationReducer>[1][]) => actions.reduce(automationReducer, view);
const event = (e: AutomationEvent, now = NOW) => ({ type: "event" as const, event: e, now });

describe("automationReducer: the paused card follows main's word only", () => {
  test("a paused event shows the card, kept for 10 minutes from when it paused", () => {
    expect(step(IDLE, event(paused()))).toEqual({
      kind: "paused",
      task: { id: ID, reason: "click", done: ["Open Mail"], left: ["Click “Send” in Mail"], until: NOW + 600_000 },
      sending: false,
    });
  });

  test("the same task paused again (a question after Continue) keeps its first expiry and is clickable again", () => {
    const first = step(IDLE, event(paused()), { type: "sent", id: ID });
    const again = step(first, event(paused({ question: "Did I click “Send” before you took over?" }), NOW + 60_000));
    expect(again).toMatchObject({ kind: "paused", sending: false, task: { until: NOW + 600_000, question: "Did I click “Send” before you took over?" } });
  });

  test("a new task's pause replaces the old card", () => {
    const view = step(IDLE, event(paused()), event(paused({ id: OTHER }), NOW + 5_000));
    expect(view).toMatchObject({ kind: "paused", task: { id: OTHER, until: NOW + 5_000 + 600_000 } });
  });

  test("a click disables the controls until main answers; a click for another id changes nothing", () => {
    const view = step(IDLE, event(paused()));
    expect(step(view, { type: "sent", id: ID })).toMatchObject({ sending: true });
    expect(step(view, { type: "sent", id: OTHER })).toEqual(view);
  });

  test("resumed: the card goes and the run is shown as going (Escape stops it)", () => {
    expect(step(IDLE, event(paused()), { type: "sent", id: ID }, event({ type: "resumed", id: ID }))).toEqual({ kind: "running", id: ID });
  });

  test("ended: main's words are said once, then the panel is back to idle", () => {
    const said = step(IDLE, event(paused()), event({ type: "ended", id: ID, say: "Okay, I stopped that task." }));
    expect(said).toEqual({ kind: "said", text: "Okay, I stopped that task." });
    expect(step(said, { type: "seen" })).toEqual(IDLE);
  });

  test("ended after a resumed run says its words too", () => {
    expect(step(IDLE, event(paused()), event({ type: "resumed", id: ID }), event({ type: "ended", id: ID, say: "Done." }))).toEqual({ kind: "said", text: "Done." });
  });

  test("events for a task the card does not hold are ignored", () => {
    const view = step(IDLE, event(paused()));
    expect(step(view, event({ type: "resumed", id: OTHER }))).toEqual(view);
    expect(step(view, event({ type: "ended", id: OTHER, say: "Stopped." }))).toEqual(view);
    expect(step(IDLE, event({ type: "resumed", id: ID }))).toEqual(IDLE);
    expect(step(IDLE, event({ type: "ended", id: ID, say: "Stopped." }))).toEqual(IDLE);
  });

  test("main refused (a stale id, expired between clicks): the card goes with a plain line", () => {
    expect(step(IDLE, event(paused()), { type: "sent", id: ID }, { type: "refused", id: ID })).toEqual({ kind: "said", text: "That task can’t continue anymore." });
    expect(step(IDLE, event(paused()), { type: "refused", id: OTHER })).toMatchObject({ kind: "paused" });
  });

  test("nothing here ever sends Continue: the reducer has no timer and no automatic step", () => {
    // A paused card stays paused however much time passes; only main's 'ended' (expiry) removes it.
    const view = step(IDLE, event(paused()));
    expect(step(view, { type: "seen" })).toEqual(view);
  });
});
