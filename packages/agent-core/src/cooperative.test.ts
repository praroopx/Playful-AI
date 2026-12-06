import { describe, expect, test } from "bun:test";
import { CATALOG } from "./actions";
import type { Resolved } from "./catalog";
import { runTask } from "./loop";
import { PAUSE_EXPIRY_MS, type PausedPlan, type PlanResult, resumePlan, runPlan } from "./plan";
import type { ExecResult, Executor } from "./step";

// Cooperative Control P2: pause and resume in agent-core, with fakes. "pause" stands for the host monitor seeing a
// person act (P3 will wire the real signal); "INTERRUPTED" is the host's own latch reaching an action.
const step = (action: string, args: Record<string, unknown>, expect?: Record<string, string>) => ({ action, args, ...(expect ? { expect } : {}) });
const click = (name: string) => step("click", { app: "Mail", target: { name } });
const vol = (level: number) => step("set_volume", { level });
const ctl = (name: string): Resolved => ({ handle: name, app: "Mail", role: "AXButton", name });

type Hooks = {
  onResolve?: (n: number) => Promise<void> | void;
  onExecute?: (name: string, n: number, args: unknown, target?: Resolved) => Promise<ExecResult | void> | ExecResult | void;
  effect?: "present" | "absent" | "unknown";
  front?: string;
  controls?: Resolved[];
};
function executor(h: Hooks = {}) {
  const log: string[] = [];
  let resolves = 0, executes = 0;
  const ex: Executor = {
    async resolve(_name, args) {
      resolves++;
      log.push(`resolve ${(args as { target: { name: string } }).target.name}`);
      await h.onResolve?.(resolves);
      const want = (args as { target: { name: string } }).target.name;
      const found = (h.controls ?? [ctl("Send"), ctl("Archive"), ctl("Reply")]).find((c) => c.name === want);
      return found ? { ok: true, target: found } : { ok: false, code: "NOT_FOUND", message: `I can’t find “${want}”.`, retry: "safe", candidates: ["Reply"] };
    },
    async execute(name, args, signal, target) {
      executes++;
      log.push(`execute ${name}${target ? ` ${target.name}` : ` ${JSON.stringify(args)}`}`);
      const r = await h.onExecute?.(name, executes, args, target);
      if (r) return r;
      if (signal.aborted) return { ok: false, code: "CANCELLED", message: "Stopped.", retry: "safe" };
      return { ok: true, detail: `${name} done.` };
    },
    async observe() {
      return { frontmostApp: h.front ?? "Mail" };
    },
    ...(h.effect ? { checkEffect: async () => h.effect! } : {}),
  };
  return { ex, log, counts: () => ({ resolves, executes }) };
}
function base(ex: Executor, extra: Partial<{ confirm: (t: string, s: AbortSignal) => Promise<boolean>; neverRead: string[]; signal: AbortSignal; pause: AbortSignal; now: () => number }> = {}) {
  return { catalog: CATALOG, executor: ex, confirm: extra.confirm ?? (async () => true), neverRead: extra.neverRead ?? ["1Password"], signal: extra.signal ?? new AbortController().signal, ...extra };
}
const cp = (r: PlanResult): PausedPlan => {
  if (!r.checkpoint) throw new Error(`no checkpoint: ${r.stopped} ${r.say}`);
  return r.checkpoint;
};

describe("pausing: before, during and after an action", () => {
  test("already paused before the first step: nothing is looked up or run; the whole plan is kept", async () => {
    const pause = new AbortController();
    pause.abort();
    const { ex, log } = executor();
    const r = await runPlan({ ...base(ex, { pause: pause.signal }), plan: { steps: [vol(10), vol(20)] } });
    expect(r.stopped).toBe("paused");
    expect(log).toEqual([]);
    expect(cp(r)).toMatchObject({ next: 0, done: [], state: "paused" });
    expect(cp(r).uncertain).toBeUndefined();
  });

  test("during target resolution: the action never runs (delivery none)", async () => {
    const pause = new AbortController();
    const { ex, log } = executor({ onResolve: () => pause.abort() });
    const r = await runPlan({ ...base(ex, { pause: pause.signal }), plan: { steps: [vol(10), click("Send")] } });
    expect(log).toEqual(["execute set_volume {\"level\":10}", "resolve Send"]);
    expect(cp(r)).toMatchObject({ next: 1 });
    expect(cp(r).done.map((d) => d.outcome)).toEqual(["done"]);
  });

  test("during the confirmation: it is a pause, not a 'no', and nothing runs", async () => {
    const pause = new AbortController();
    const { ex, log } = executor();
    const confirm = (_t: string, s: AbortSignal) => {
      setTimeout(() => pause.abort(), 5);
      return new Promise<boolean>((resolve) => s.addEventListener("abort", () => resolve(false)));
    };
    const r = await runPlan({ ...base(ex, { pause: pause.signal, confirm }), plan: { steps: [click("Send")] } });
    expect(r.stopped).toBe("paused");
    expect(log).toEqual(["resolve Send"]);
    expect(cp(r)).toMatchObject({ next: 0 });
  });

  test("during the action, the host confirms it stopped safely: not done, not uncertain", async () => {
    const pause = new AbortController();
    const { ex } = executor({ onExecute: () => (pause.abort(), { ok: false, code: "CANCELLED", message: "Stopped.", retry: "safe" }) });
    const r = await runPlan({ ...base(ex, { pause: pause.signal }), plan: { steps: [vol(10), vol(20)] } });
    expect(cp(r)).toMatchObject({ next: 0, done: [] });
    expect(cp(r).uncertain).toBeUndefined();
  });

  test("during the action, the outcome is unknown (host killed): UNCERTAIN, and the plan moves past it without replaying", async () => {
    const pause = new AbortController();
    const { ex } = executor({ onExecute: () => (pause.abort(), { ok: false, code: "HOST_UNRESPONSIVE", message: "Restarted.", retry: "unsafe" }) });
    const r = await runPlan({ ...base(ex, { pause: pause.signal }), plan: { steps: [click("Send"), vol(20)] } });
    expect(cp(r)).toMatchObject({ next: 1, uncertain: 0 });
    expect(cp(r).done.map((d) => d.outcome)).toEqual(["uncertain"]);
  });

  test("the action finished and verified before the pause took effect: done, and the next step does not start", async () => {
    const pause = new AbortController();
    const { ex, log } = executor({ onExecute: () => (pause.abort(), { ok: true, detail: "The volume is 10%.", verified: true }) });
    const r = await runPlan({ ...base(ex, { pause: pause.signal }), plan: { steps: [vol(10), vol(20)] } });
    expect(log).toEqual(["execute set_volume {\"level\":10}"]);
    expect(cp(r)).toMatchObject({ next: 1 });
    expect(cp(r).done.map((d) => d.outcome)).toEqual(["done"]);
  });

  test("the host's own latch (INTERRUPTED, retry safe) pauses even before our pause signal arrives", async () => {
    const { ex, log } = executor({ onExecute: (_n, n) => (n === 2 ? { ok: false, code: "INTERRUPTED", message: "You took over, so I’ll leave it to you.", retry: "safe" } : undefined) });
    const r = await runPlan({ ...base(ex), plan: { steps: [vol(10), vol(20), vol(30)] } });
    expect(r.stopped).toBe("paused");
    expect(log).toHaveLength(2);
    expect(cp(r)).toMatchObject({ next: 1 });
  });

  test("Escape and a pause together: Escape wins, the task is cancelled (nothing to resume)", async () => {
    const pause = new AbortController();
    const cancel = new AbortController();
    const { ex } = executor({ onExecute: () => (pause.abort(), cancel.abort(), undefined) });
    const r = await runPlan({ ...base(ex, { pause: pause.signal, signal: cancel.signal }), plan: { steps: [vol(10)] } });
    expect(r.stopped).toBe("cancelled");
    expect(r.checkpoint).toBeUndefined();
  });

  test("exploration (ReAct) is not resumable: a person taking over stops it", async () => {
    const pause = new AbortController();
    const { ex } = executor({ onExecute: () => (pause.abort(), undefined) });
    let i = 0;
    const r = await runTask({ ...base(ex, { pause: pause.signal }), planner: { next: async () => (i++ < 3 ? { type: "act", action: "set_volume", args: { level: 5 } } : { type: "finish", say: "x" }) } });
    expect(r).toMatchObject({ stopped: "interrupted", say: "You took over, so I’ll leave it to you." });
  });
});

describe("resuming: only explicitly, once, and only after looking again", () => {
  const pausedPlan = async (steps: unknown[], h: Hooks = {}, extra = {}) => {
    const pause = new AbortController();
    let fired = false;
    const { ex, log, counts } = executor({
      ...h,
      onExecute: async (name, n, args, target) => {
        const r = await h.onExecute?.(name, n, args, target);
        if (!fired) {
          // The first action finishes and verifies, then the person takes over: it is done, the rest waits.
          fired = true;
          pause.abort();
          return r ?? { ok: true, detail: `${name} done.`, verified: true };
        }
        return r;
      },
    });
    const r = await runPlan({ ...base(ex, { pause: pause.signal, ...extra }), plan: { steps } });
    return { r, ex, log, counts, checkpoint: cp(r) };
  };

  test("it never resumes by itself: after the pause nothing more happens", async () => {
    const { counts } = await pausedPlan([vol(10), vol(20)]);
    const before = counts().executes;
    await Bun.sleep(50);
    expect(counts().executes).toBe(before);
  });

  test("a wrong id, a second resume, and two resumes at once are refused; exactly one goes ahead", async () => {
    const { ex, log, checkpoint } = await pausedPlan([vol(10), vol(20)]);
    expect(await resumePlan({ ...base(ex), checkpoint, permit: { id: "not-it" } })).toMatchObject({ stopped: "rejected" });
    const [a, b] = await Promise.all([resumePlan({ ...base(ex), checkpoint, permit: { id: checkpoint.id } }), resumePlan({ ...base(ex), checkpoint, permit: { id: checkpoint.id } })]);
    expect([a.stopped, b.stopped].sort()).toEqual(["finished", "rejected"]);
    expect(log.filter((l) => l.startsWith("execute"))).toHaveLength(2); // step 1 before the pause, step 2 once
    expect(await resumePlan({ ...base(ex), checkpoint, permit: { id: checkpoint.id } })).toMatchObject({ stopped: "rejected" });
    expect(checkpoint.state).toBe("ended");
  });

  test("a paused plan expires after 10 minutes and is dropped", async () => {
    let clock = 0;
    const { ex, log, checkpoint } = await pausedPlan([vol(10), vol(20)], {}, { now: () => clock });
    clock = PAUSE_EXPIRY_MS + 1;
    expect(await resumePlan({ ...base(ex, { now: () => clock }), checkpoint, permit: { id: checkpoint.id } })).toMatchObject({ stopped: "expired" });
    expect(log.filter((l) => l.startsWith("execute"))).toHaveLength(1);
    expect(checkpoint.state).toBe("ended");
  });

  test("on resume every remaining control is resolved again and a sensitive step is confirmed again", async () => {
    const asked: string[] = [];
    const { ex, log, checkpoint } = await pausedPlan([vol(10), click("Archive"), click("Send")], {}, { confirm: async (t: string) => (asked.push(t), true) });
    expect(checkpoint.next).toBe(1);
    const r = await resumePlan({ ...base(ex, { confirm: async (t) => (asked.push(t), true) }), checkpoint, permit: { id: checkpoint.id } });
    expect(r.stopped).toBe("finished");
    expect(log.slice(1)).toEqual(["resolve Archive", "execute click Archive", "resolve Send", "execute click Send"]);
    expect(asked).toEqual(["Click “Archive” in Mail", "Click “Send” in Mail"]);
  });

  test("policy is re-checked on resume: an app added to the Never-read list while paused stops the rest", async () => {
    const { ex, log, checkpoint } = await pausedPlan([vol(10), click("Send")]);
    const r = await resumePlan({ ...base(ex, { neverRead: ["Mail"] }), checkpoint, permit: { id: checkpoint.id } });
    expect(r.stopped).toBe("denied");
    expect(log).toHaveLength(1);
  });

  test("changed application state: a renamed control is not acted on; the re-plan hears what it is now", async () => {
    const { ex, log, checkpoint } = await pausedPlan([vol(10), click("Send")], { controls: [ctl("Send it")] });
    let failure = "";
    const r = await resumePlan({ ...base(ex), checkpoint, permit: { id: checkpoint.id }, replan: async (ctx) => ((failure = ctx.failure), null) });
    expect(r.stopped).toBe("failed");
    expect(log.filter((l) => l.startsWith("execute click"))).toEqual([]);
    expect(failure).toContain("I can’t find “Send”");
  });

  test("changed application state: the app is no longer in front after the pause, so nothing more runs", async () => {
    const { ex, log, checkpoint } = await pausedPlan([step("open_app", { app: "Mail" }, { frontmostApp: "Mail" }), vol(20)], { front: "Mail" });
    const away = executor({ front: "Safari" });
    const r = await resumePlan({ ...base(away.ex), checkpoint, permit: { id: checkpoint.id } });
    expect(r).toMatchObject({ stopped: "failed", say: "Sorry, Mail isn’t in front any more." });
    expect(away.log).toEqual([]);
    expect(log).toHaveLength(1);
  });

  test("a pause during the resumed run gives a new checkpoint; the old one stays refused", async () => {
    const { ex, checkpoint } = await pausedPlan([vol(10), vol(20), vol(30)]);
    const again = new AbortController();
    const second = executor({ onExecute: () => (again.abort(), { ok: true, detail: "done", verified: true }) });
    const r = await resumePlan({ ...base(second.ex, { pause: again.signal }), checkpoint, permit: { id: checkpoint.id } });
    expect(r.stopped).toBe("paused");
    expect(cp(r).id).not.toBe(checkpoint.id);
    expect(cp(r).next).toBe(2);
    expect(await resumePlan({ ...base(ex), checkpoint, permit: { id: checkpoint.id } })).toMatchObject({ stopped: "rejected" });
  });
});

describe("uncertain steps are never replayed blindly", () => {
  const uncertainPlan = async (h: Hooks = {}) => {
    const pause = new AbortController();
    let first = true;
    const { ex, log } = executor({
      ...h,
      onExecute: () => {
        if (!first) return undefined;
        first = false;
        pause.abort();
        return { ok: false, code: "HOST_UNRESPONSIVE", message: "Restarted.", retry: "unsafe" };
      },
    });
    const r = await runPlan({ ...base(ex, { pause: pause.signal }), plan: { steps: [click("Send"), vol(20)] } });
    return { ex, log, checkpoint: cp(r) };
  };

  test("the effect is checked and present: marked done, not repeated, the plan continues", async () => {
    const { ex, log, checkpoint } = await uncertainPlan({ effect: "present" });
    const r = await resumePlan({ ...base(ex), checkpoint, permit: { id: checkpoint.id } });
    expect(r.stopped).toBe("finished");
    expect(log.filter((l) => l === "execute click Send")).toHaveLength(1);
    expect(r.steps.find((s) => s.action === "click")!.outcome).toBe("done");
  });

  test("the effect is checked and absent: it asks; only an explicit 'redo' runs it again, through confirmation", async () => {
    const { ex, log, checkpoint } = await uncertainPlan({ effect: "absent" });
    const ask = await resumePlan({ ...base(ex), checkpoint, permit: { id: checkpoint.id } });
    expect(ask).toMatchObject({ stopped: "paused", needsDecision: true });
    expect(ask.say).toContain("It looks like I didn’t click “Send” in Mail");
    expect(checkpoint.state).toBe("paused"); // not used up: the decision is still to come
    const asked: string[] = [];
    const r = await resumePlan({ ...base(ex, { confirm: async (t) => (asked.push(t), true) }), checkpoint, permit: { id: checkpoint.id, uncertain: "redo" } });
    expect(r.stopped).toBe("finished");
    expect(asked).toEqual(["Click “Send” in Mail"]);
    expect(log.filter((l) => l === "execute click Send")).toHaveLength(2); // once before, once on the user's redo
  });

  test("the effect cannot be checked: it asks; 'happened' skips it and the rest continues", async () => {
    const { ex, log, checkpoint } = await uncertainPlan();
    const ask = await resumePlan({ ...base(ex), checkpoint, permit: { id: checkpoint.id } });
    expect(ask).toMatchObject({ stopped: "paused", needsDecision: true, say: "Did I click “Send” in Mail before you took over? Tell me it happened, or to do it again." });
    expect(log.filter((l) => l.startsWith("execute"))).toHaveLength(1);
    const r = await resumePlan({ ...base(ex), checkpoint, permit: { id: checkpoint.id, uncertain: "happened" } });
    expect(r.stopped).toBe("finished");
    expect(log.filter((l) => l === "execute click Send")).toHaveLength(1);
  });

  test("a re-plan cannot slip the uncertain step back in", async () => {
    const { ex, log, checkpoint } = await uncertainPlan({ effect: "absent", controls: [ctl("Send")] });
    const r = await resumePlan({
      ...base(ex),
      checkpoint,
      permit: { id: checkpoint.id, uncertain: "happened" }, // "happened" is ignored when the check says absent: it still asks
    });
    expect(r).toMatchObject({ needsDecision: true });
    // A plan that failed after the uncertain step, whose re-plan proposes the same click again, is refused.
    const pause = new AbortController();
    let n = 0;
    const second = executor({ onExecute: () => (n++ === 0 ? (pause.abort(), { ok: false, code: "HOST_UNRESPONSIVE", message: "x", retry: "unsafe" }) : { ok: false, code: "X", message: "Failed.", retry: "unsafe" }) });
    const first = await runPlan({ ...base(second.ex, { pause: pause.signal }), plan: { steps: [click("Send"), vol(20)] } });
    const resumed = await resumePlan({
      ...base(second.ex, { pause: new AbortController().signal }),
      checkpoint: cp(first),
      permit: { id: cp(first).id, uncertain: "happened" },
      replan: async () => ({ steps: [click("Send"), vol(30)] }),
    });
    expect(resumed.say).toBe("Sorry, I almost did the same thing twice, so I held off.");
    expect(second.log.filter((l) => l === "execute click Send")).toHaveLength(1);
    expect(log).toBeDefined();
  });
});

describe("randomized: a pause at any moment never runs a step after it, and never runs one twice", () => {
  test("500 runs, 4-step plans, pause at a random point, then resume with a random decision", async () => {
    for (let run = 0; run < 500; run++) {
      const pause = new AbortController();
      const at = Math.floor(Math.random() * 12);
      let tick = 0;
      let pausedAtExecutes = -1;
      let resuming = false;
      const execCounts = new Map<string, number>();
      const effective: string[] = []; // executions that may have taken effect (not the ones the host stopped safely)
      const tickMaybePause = () => {
        if (tick++ === at && !pause.signal.aborted) pause.abort();
      };
      const h: Hooks = {
        effect: (["present", "absent", "unknown"] as const)[run % 3],
        onResolve: tickMaybePause,
        onExecute: (name, _n, args, target) => {
          tickMaybePause();
          if (pause.signal.aborted && pausedAtExecutes < 0) pausedAtExecutes = [...execCounts.values()].reduce((a, b) => a + b, 0);
          const outcomes: ExecResult[] = [
            { ok: true, detail: "ok" },
            { ok: false, code: "CANCELLED", message: "Stopped.", retry: "safe" },
            { ok: false, code: "HOST_UNRESPONSIVE", message: "?", retry: "unsafe" },
          ];
          const result = pause.signal.aborted && !resuming ? outcomes[run % 3]! : undefined;
          if (!(result && !result.ok && result.retry === "safe")) effective.push(`${name} ${target ? target.name : JSON.stringify(args)}`);
          return result;
        },
      };
      const { ex, log } = executor(h);
      const plan = { steps: [click("Send"), vol(11), click("Archive"), vol(22)] };
      const confirm = async () => {
        tickMaybePause();
        return true;
      };
      const r = await runPlan({ ...base(ex, { pause: pause.signal, confirm }), plan });
      const executedBeforeResume = log.filter((l) => l.startsWith("execute")).length;
      if (r.stopped !== "paused") {
        expect(r.stopped).toBe("finished");
        continue;
      }
      const c = cp(r);
      // Nothing started after the pause, apart from the one action that was already in flight.
      expect(executedBeforeResume).toBeLessThanOrEqual(c.next + 1);
      // Done + uncertain + remaining = the whole plan.
      expect(c.done.length + (plan.steps.length - c.next)).toBe(plan.steps.length);
      const decision = (["happened", "redo", undefined] as const)[run % 3];
      resuming = true;
      const resumed = await resumePlan({ ...base(ex, { confirm }), checkpoint: c, permit: { id: c.id, ...(decision ? { uncertain: decision } : {}) } });
      // Each step ran at most once, except an uncertain one the user explicitly asked to redo.
      plan.steps.forEach((s, i) => {
        const key = s.action === "click" ? `click ${(s.args.target as { name: string }).name}` : `set_volume ${JSON.stringify(s.args)}`;
        const times = effective.filter((l) => l === key).length;
        const redone = decision === "redo" && c.uncertain === i;
        expect([run, key, times <= (redone ? 2 : 1)]).toEqual([run, key, true]);
      });
      expect(log).toBeDefined();
      expect(["finished", "paused"]).toContain(resumed.stopped);
      execCounts.clear();
    }
  });
});
