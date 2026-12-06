import { describe, expect, test } from "bun:test";
import { CATALOG } from "@desktop-agent/agent-core";
import type { Brain, BrainEvent, BrainMessage, ToolSpec } from "./brain";
import { catalogTools, createBrainPlanner, createReplanner, planTools } from "./planner";

function fakeBrain(replies: BrainEvent[][]): Brain & { seen: { history: BrainMessage[]; tools?: ToolSpec[] }[] } {
  const seen: { history: BrainMessage[]; tools?: ToolSpec[] }[] = [];
  return {
    seen,
    async *stream(_system, history, _signal, tools) {
      seen.push({ history: structuredClone(history), tools });
      yield* replies.shift() ?? [];
    },
  };
}
const signal = new AbortController().signal;
const chat = [{ role: "user" as const, content: "open spotify and skip this song" }];

describe("catalogTools", () => {
  test("every catalog action becomes a tool with a JSON Schema of its arguments; defaulted fields are optional", () => {
    const tools = catalogTools(CATALOG);
    expect(tools.map((t) => t.name)).toEqual(CATALOG.map((s) => s.name));
    const note = tools.find((t) => t.name === "new_note")!;
    expect(note.parameters).toMatchObject({ type: "object", required: ["title"] });
    expect(JSON.stringify(tools)).not.toContain("$schema");
  });
});

describe("createBrainPlanner", () => {
  test("the first tool call the brain already made is the first step, without asking again", async () => {
    const brain = fakeBrain([]);
    const planner = createBrainPlanner({ brain, system: "s", chat, tools: [], first: { id: "c1", name: "open_app", args: { app: "Spotify" } } });
    expect(await planner.next([], signal)).toEqual({ type: "act", action: "open_app", args: { app: "Spotify" } });
    expect(brain.seen).toHaveLength(0);
  });

  test("each next step shows the brain every earlier step as a tool call and its result", async () => {
    const brain = fakeBrain([[{ type: "tool", call: { id: "x", name: "next_track", args: { app: "Spotify" } } }]]);
    const planner = createBrainPlanner({ brain, system: "s", chat, tools: catalogTools(CATALOG) });
    const plan = await planner.next([{ action: "open_app", args: { app: "Spotify" }, outcome: "done", detail: "Spotify is open and in front." }], signal);
    expect(plan).toEqual({ type: "act", action: "next_track", args: { app: "Spotify" } });
    expect(brain.seen[0]!.history).toEqual([
      ...chat,
      { role: "assistant", content: "", toolCalls: [{ id: "step_1", name: "open_app", args: { app: "Spotify" } }] },
      { role: "tool", toolCallId: "step_1", content: "done: Spotify is open and in front." },
    ]);
    expect(brain.seen[0]!.tools?.length).toBe(CATALOG.length);
  });

  test("when the brain answers in words instead of a tool, the task finishes with those words (markdown and secrets removed)", async () => {
    const brain = fakeBrain([[{ type: "text", delta: "**Skipped** it. Key gsk_abcdEFGH1234ijklMNOP5678qrstUVWX" }]]);
    const planner = createBrainPlanner({ brain, system: "s", chat, tools: [] });
    expect(await planner.next([], signal)).toEqual({ type: "finish", say: "Skipped it. Key [hidden]" });
  });

  test("an empty answer still finishes with something to say", async () => {
    expect(await createBrainPlanner({ brain: fakeBrain([[]]), system: "s", chat, tools: [] }).next([], signal)).toEqual({ type: "finish", say: "Done." });
  });
});

describe("plan mode tools (R3)", () => {
  test("the plan tool, explore, and (Phase A) remember, forget and save_skill; the plan tool lists every action compactly and never offers reads", () => {
    const tools = planTools(CATALOG);
    expect(tools.map((t) => t.name)).toEqual(["submit_plan", "explore", "remember", "forget", "save_skill"]);
    const plan = tools[0]!;
    expect(plan.description).toContain("set_volume {level 0-100}");
    expect(plan.description).toContain("play_pause {app=Music|Spotify}");
    expect(plan.description).toContain("click {app, target}");
    expect(plan.description).not.toContain("read_app");
    expect(plan.description).toContain("play_music {app=Music|Spotify}"); // the skillbook, compactly
    const props = (plan.parameters as { properties: Record<string, unknown> }).properties;
    expect(Object.keys(props).sort()).toEqual(["params", "skill", "steps"]);
    const actions = (plan.parameters as { properties: { steps: { items: { properties: { action: { enum: string[] } } } } } }).properties.steps.items.properties.action.enum;
    expect(actions).not.toContain("read_app");
    expect(actions).toHaveLength(CATALOG.filter((s) => !s.read).length);
  });

  test("a re-plan shows the brain its plan, what ran and why it stopped, and offers only the plan tool", async () => {
    const brain = fakeBrain([[{ type: "tool", call: { id: "p2", name: "submit_plan", args: { steps: [{ action: "next_track", args: { app: "Music" } }] } } }], [{ type: "text", delta: "Can't." }]]);
    const replan = createReplanner({ brain, system: "s", chat, tools: planTools(CATALOG), firstPlan: { steps: [{ action: "open_app", args: { app: "Spotify" } }] } });
    const ctx = { done: [{ action: "open_app", args: { app: "Spotify" }, outcome: "failed" as const, detail: "Not installed." }], failure: "open_app failed: Not installed.", attempt: 1 };
    expect(await replan(ctx, signal)).toEqual({ steps: [{ action: "next_track", args: { app: "Music" } }] });
    expect(brain.seen[0]!.tools?.map((t) => t.name)).toEqual(["submit_plan"]);
    const last = brain.seen[0]!.history.at(-1) as { role: string; content: string };
    expect(last.role).toBe("tool");
    expect(last.content).toContain("Ran: nothing. Stopped: open_app failed: Not installed.");
    expect(await replan({ ...ctx, attempt: 2 }, signal)).toBeNull(); // answered in words: gave up
  });
});
