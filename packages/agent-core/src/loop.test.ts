import { describe, expect, test } from "bun:test";
import { z } from "@desktop-agent/shared/zod";
import { defineAction } from "./catalog";
import { decide } from "./policy";
import { runTask, type ExecResult, type NextStep, type Planner } from "./loop";

const openApp = defineAction({
  name: "open_app",
  description: "Open an app and bring it to the front.",
  args: z.object({ app: z.string().min(1) }),
  risk: "auto",
  describe: ({ app }) => `Open ${app}`,
});
const snapshot = defineAction({
  name: "read_app",
  description: "Read the controls of the app in front.",
  args: z.object({ app: z.string().min(1) }),
  risk: "auto",
  read: true,
  describe: ({ app }) => `Read ${app}`,
});
const trash = defineAction({
  name: "move_to_trash",
  description: "Move a file to the Trash.",
  args: z.object({ path: z.string().min(1) }),
  risk: "confirm",
  describe: ({ path }) => `Move ${path} to the Trash`,
});
const catalog = [openApp, snapshot, trash];

/** A planner that plays back a fixed script and records what it was shown. */
function scripted(plans: NextStep[]): Planner & { seen: unknown[][] } {
  const seen: unknown[][] = [];
  let i = 0;
  return {
    seen,
    async next(history) {
      seen.push(structuredClone(history));
      return plans[i++] ?? { type: "finish", say: "Done." };
    },
  };
}
const act = (action: string, args: unknown): NextStep => ({ type: "act", action, args });

function executor(results: Record<string, ExecResult | ExecResult[]> = {}) {
  const calls: { name: string; args: unknown }[] = [];
  return {
    calls,
    async execute(name: string, args: unknown, _signal?: AbortSignal): Promise<ExecResult> {
      calls.push({ name, args });
      const r = results[name];
      if (Array.isArray(r)) return r.shift() ?? { ok: true, detail: "ok" };
      return r ?? { ok: true, detail: `${name} done` };
    },
  };
}
const never = async () => {
  throw new Error("confirm must not be asked");
};
const base = { catalog, neverRead: ["1Password", "Messages"], signal: new AbortController().signal };

describe("policy", () => {
  test("safe actions run, sensitive ones ask, apps on the Never read list are refused", () => {
    expect(decide(openApp, { app: "Spotify" }, ["1Password"])).toEqual({ verdict: "run" });
    expect(decide(trash, { path: "/x" }, [])).toEqual({ verdict: "confirm" });
    expect(decide(snapshot, { app: "1password" }, ["1Password"]).verdict).toBe("deny"); // case does not matter
    expect(decide(openApp, { app: " Messages " }, ["Messages"]).verdict).toBe("deny");
  });
});

describe("runTask", () => {
  // First real run (2026-12-06): the same step done twice. Asked again for the step it just did, Reze finishes.
  test("the same app-level step asked for again right after it was done is not done twice", async () => {
    const exec = executor({ open_app: { ok: true, detail: "Spotify is open." } });
    const result = await runTask({ ...base, planner: scripted([act("open_app", { app: "Spotify" }), act("open_app", { app: "Spotify" })]), executor: exec, confirm: never });
    expect(exec.calls).toHaveLength(1);
    expect(result).toMatchObject({ stopped: "finished", say: "Spotify is open." });
  });

  test("exploring, a spoken app name becomes the real one before the policy check (a nickname can't dodge Never-read)", async () => {
    const exec = { ...executor(), appName: async (n: string) => (n === "pw" ? "1Password" : n === "Brave" ? "Brave Browser" : null) };
    const denied = await runTask({ ...base, planner: scripted([act("open_app", { app: "pw" })]), executor: exec, confirm: never });
    expect(denied.stopped).toBe("denied");
    expect(exec.calls).toEqual([]);
    const ok = await runTask({ ...base, planner: scripted([act("open_app", { app: "Brave" })]), executor: exec, confirm: never });
    expect(exec.calls).toEqual([{ name: "open_app", args: { app: "Brave Browser" } }]);
    expect(ok.stopped).toBe("finished");
  });

  test("a safe action runs at once and its result goes back to the planner", async () => {
    const planner = scripted([act("open_app", { app: "Spotify" }), { type: "finish", say: "Spotify is open." }]);
    const exec = executor();
    const result = await runTask({ ...base, planner, executor: exec, confirm: never });
    expect(exec.calls).toEqual([{ name: "open_app", args: { app: "Spotify" } }]);
    expect(result).toMatchObject({ stopped: "finished", say: "Spotify is open." });
    expect(planner.seen[1]).toEqual([{ action: "open_app", args: { app: "Spotify" }, outcome: "done", detail: "open_app done" }]);
  });

  test("a sensitive action runs only after the user confirms, with the exact words of what will happen", async () => {
    const asked: string[] = [];
    const exec = executor();
    await runTask({
      ...base,
      planner: scripted([act("move_to_trash", { path: "/tmp/a.txt" })]),
      executor: exec,
      confirm: async (text) => (asked.push(text), true),
    });
    expect(asked).toEqual(["Move /tmp/a.txt to the Trash"]);
    expect(exec.calls).toHaveLength(1);
  });

  test("declined: nothing runs and the task stops at once, saying so", async () => {
    const exec = executor();
    const result = await runTask({ ...base, planner: scripted([act("move_to_trash", { path: "/tmp/a.txt" })]), executor: exec, confirm: async () => false });
    expect(exec.calls).toEqual([]);
    expect(result.stopped).toBe("declined");
    expect(result.say).toBe("Okay, I didn’t move /tmp/a.txt to the Trash.");
  });

  test("an app on the Never read list is refused without running, and exploration stops there (no other routes tried)", async () => {
    const planner = scripted([act("read_app", { app: "1Password" }), act("read_app", { app: "1Password.app" })]);
    const exec = executor();
    const result = await runTask({ ...base, planner, executor: exec, confirm: never });
    expect(exec.calls).toEqual([]);
    expect(planner.seen).toHaveLength(1);
    expect(result).toMatchObject({ stopped: "denied", say: "Sorry, I can’t do that: 1Password is on the Never read list." });
  });

  test("unknown actions and bad arguments never reach the executor and count as failures: two in a row stop it", async () => {
    const planner = scripted([act("run_shell", { cmd: "rm -rf ~" }), act("open_app", { app: "" }), { type: "finish", say: "x" }]);
    const exec = executor();
    const result = await runTask({ ...base, planner, executor: exec, confirm: never });
    expect(exec.calls).toEqual([]);
    expect(planner.seen[1]![0]).toMatchObject({ action: "run_shell", outcome: "invalid", detail: "There is no action called run_shell." });
    expect(result).toMatchObject({ stopped: "failures", say: "Sorry, I couldn’t work out how to do that." }); // no internals read aloud
  });

  test("two failures in a row stop the task and it says what happened", async () => {
    const fail: ExecResult = { ok: false, code: "APP_NOT_FOUND", message: "Spotify isn’t installed.", retry: "unsafe" };
    const exec = executor({ open_app: [fail, fail] });
    const result = await runTask({ ...base, planner: scripted([act("open_app", { app: "Spotify" }), act("open_app", { app: "Spotify" })]), executor: exec, confirm: never });
    expect(result.stopped).toBe("failures");
    expect(result.say).toBe("Sorry, Spotify isn’t installed.");
  });

  test("a failure then a success keeps going (only failures in a row count)", async () => {
    const fail: ExecResult = { ok: false, code: "TIMEOUT", message: "It took too long.", retry: "unsafe" };
    const exec = executor({ open_app: [fail, { ok: true, detail: "ok" }, fail] });
    const plans = [act("open_app", { app: "A" }), act("open_app", { app: "A" }), act("open_app", { app: "A" }), { type: "finish", say: "Done." } as NextStep];
    expect((await runTask({ ...base, planner: scripted(plans), executor: exec, confirm: never })).stopped).toBe("finished");
  });

  test("a read that fails with a safe-to-retry error is retried once; an action is never retried", async () => {
    const flaky: ExecResult = { ok: false, code: "STALE_REF", message: "The app changed.", retry: "safe" };
    const exec = executor({ read_app: [flaky, { ok: true, detail: "tree" }], open_app: [{ ...flaky }] });
    await runTask({ ...base, planner: scripted([act("read_app", { app: "TextEdit" }), act("open_app", { app: "TextEdit" })]), executor: exec, confirm: never });
    expect(exec.calls.map((c) => c.name)).toEqual(["read_app", "read_app", "open_app"]);
  });

  test("the step limit stops a planner that never finishes", async () => {
    let n = 0;
    const planner: Planner = { next: async () => act("open_app", { app: `App ${++n}` }) }; // a new step each time
    const exec = executor();
    const result = await runTask({ ...base, planner, executor: exec, confirm: never, maxSteps: 3 });
    expect(exec.calls).toHaveLength(3);
    expect(result).toMatchObject({ stopped: "limit", say: "That was taking more than 3 steps, so I left it there." });
  });

  test("Escape (abort) stops before the next step and while confirming; nothing more runs", async () => {
    const controller = new AbortController();
    const exec = executor();
    const planner = scripted([act("open_app", { app: "A" }), act("open_app", { app: "B" })]);
    const run = runTask({
      ...base,
      signal: controller.signal,
      planner,
      executor: { execute: async (name, args, signal) => (controller.abort(), exec.execute(name, args, signal)) },
      confirm: never,
    });
    const result = await run;
    expect(exec.calls).toHaveLength(1);
    expect(result).toMatchObject({ stopped: "cancelled", say: "Stopped." });

    const waiting = new AbortController();
    let asked = false;
    const pending = runTask({
      ...base,
      signal: waiting.signal,
      planner: scripted([act("move_to_trash", { path: "/x" })]),
      executor: exec,
      confirm: (_text, signal) => {
        asked = true; // the confirmation was really reached, then Escape arrives
        setTimeout(() => waiting.abort(), 5);
        return new Promise((resolve) => signal.addEventListener("abort", () => resolve(false)));
      },
    });
    expect((await pending).stopped).toBe("cancelled");
    expect(asked).toBe(true);
    expect(exec.calls).toHaveLength(1);
  });

  test("every executed, declined or refused step is reported for the action log", async () => {
    const logged: string[] = [];
    await runTask({
      ...base,
      planner: scripted([act("open_app", { app: "A" }), act("read_app", { app: "Messages" }), act("move_to_trash", { path: "/x" })]),
      executor: executor(),
      confirm: async () => false,
      onStep: (step) => logged.push(`${step.action}:${step.outcome}:${step.confirmed ?? "-"}`),
    });
    expect(logged).toEqual(["open_app:done:-", "read_app:denied:-"]); // a denial ends the task
  });
});
