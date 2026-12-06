import { describe, expect, test } from "bun:test";
import { CATALOG, type ExecResult, type Executor, PAUSE_EXPIRY_MS } from "@desktop-agent/agent-core";
import { type ActivityKind, type AutomationEvent, AutomationEventSchema } from "@desktop-agent/shared";
import { CooperativeControl } from "./cooperative";

// P3: host monitor → main-process CooperativeControl → agent-core pause → checkpoint → Continue/Stop. Fake host
// (records every request, can emit activity), real agent-core, a fake executor.
function fakeHost() {
  const requests: string[] = [];
  let listener: (kind: ActivityKind) => void = () => {};
  return {
    requests,
    emitActivity: (kind: ActivityKind) => listener(kind),
    host: {
      request: async (method: string, params?: unknown) => {
        requests.push(params === undefined ? method : `${method} ${JSON.stringify(params)}`);
        return { ok: true };
      },
      onEvent: (l: (kind: ActivityKind) => void) => ((listener = l), () => {}),
    },
  };
}
function timers() {
  const pending = new Map<number, () => void>();
  let n = 0;
  return {
    pending,
    fireAll: () => [...pending.entries()].forEach(([k, fn]) => (pending.delete(k), fn())),
    timers: { set: (fn: () => void) => (pending.set(++n, fn), n), clear: (h: unknown) => pending.delete(h as number) },
  };
}
function executor(onExecute?: (name: string, n: number, args: unknown) => ExecResult | void | Promise<ExecResult | void>) {
  const log: string[] = [];
  let n = 0;
  const ex: Executor = {
    async resolve(_name, args) {
      const want = (args as { target: { name: string } }).target.name;
      return want === "Gone" ? { ok: false, code: "APP_NOT_RUNNING", message: "Mail isn’t open.", retry: "safe" } : { ok: true, target: { handle: want, app: "Mail", role: "AXButton", name: want } };
    },
    async execute(name, args, signal) {
      n++;
      const r = await onExecute?.(name, n, args);
      log.push(`${name} ${JSON.stringify(args)}`);
      if (r) return r;
      return signal.aborted ? { ok: false, code: "CANCELLED", message: "Stopped.", retry: "safe" } : { ok: true, detail: `${name} ok`, verified: true };
    },
    async observe() {
      return { frontmostApp: "Mail" };
    },
  };
  return { ex, log };
}
const steps = (...levels: number[]) => ({ steps: levels.map((level) => ({ action: "set_volume", args: { level } })) });
const clickPlan = (...names: string[]) => ({ steps: names.map((name) => ({ action: "click", args: { app: "Mail", target: { name } } })) });

function setup(options: { now?: () => number } = {}) {
  const h = fakeHost();
  const t = timers();
  const events: AutomationEvent[] = [];
  const control = new CooperativeControl({ host: h.host, emit: (e) => events.push(AutomationEventSchema.parse(e)), timers: t.timers, ...(options.now ? { now: options.now } : {}) });
  const run = (ex: Executor, plan: unknown, signal = new AbortController().signal) => control.run({ catalog: CATALOG, executor: ex, confirm: async () => true, neverRead: ["1Password"], signal, plan });
  return { ...h, ...t, events, control, run };
}

describe("exploration under Cooperative Control (review finding 6)", () => {
  test("a person taking over stops an exploration (no checkpoint), the monitor was armed, and the control is free again", async () => {
    const s = setup();
    let asked = 0;
    const planner = { next: async () => (++asked <= 3 ? { type: "act" as const, action: "click", args: { app: "Mail", target: { name: "Inbox" } } } : { type: "finish" as const, say: "done" }) };
    const { ex, log } = executor((_n, n) => (n === 1 ? (s.emitActivity("key"), undefined) : undefined));
    const r = await s.control.explore({ catalog: CATALOG, executor: ex, planner, confirm: async () => true, neverRead: [], signal: new AbortController().signal });
    expect(r.stopped).toBe("interrupted");
    expect(log).toHaveLength(1);
    expect(s.requests.some((q) => q.startsWith("monitor.watch"))).toBe(true);
    expect(s.control.pausedId).toBeNull();
    expect((await s.run(executor().ex, steps(1))).stopped).toBe("finished");
  });

  test("an exploration cannot start while a plan runs", async () => {
    const s = setup();
    let release!: () => void;
    const { ex } = executor(() => new Promise((r) => (release = () => r(undefined))));
    const running = s.run(ex, steps(1));
    await Bun.sleep(5);
    await expect(s.control.explore({ catalog: CATALOG, executor: ex, planner: { next: async () => ({ type: "finish", say: "x" }) }, confirm: async () => true, neverRead: [], signal: new AbortController().signal })).rejects.toThrow("already running");
    release();
    await running;
  });
});

describe("a run that throws (review finding 2)", () => {
  test("a brain error during a re-plan frees the control: the monitor is disarmed and the next task can run", async () => {
    const s = setup();
    const { ex } = executor((_n, n) => (n === 1 ? { ok: false, code: "FAILED", message: "no", retry: "unsafe" } : undefined));
    const failing = s.control.run({ catalog: CATALOG, executor: ex, confirm: async () => true, neverRead: [], signal: new AbortController().signal, plan: steps(1), replan: async () => Promise.reject(new Error("Groq’s limit is reached.")) });
    await expect(failing).rejects.toThrow("limit");
    expect(s.requests.at(-1)).toBe("monitor.stop");
    const { ex: fine } = executor();
    expect((await s.run(fine, steps(2))).stopped).toBe("finished");
  });
});

describe("the pause path: host activity → main → agent-core", () => {
  test("activity from the host during a run pauses it: one checkpoint, a validated 'paused' event, nothing more runs", async () => {
    const s = setup();
    const { ex, log } = executor((_name, n) => (n === 1 ? (s.emitActivity("click"), undefined) : undefined));
    const r = await s.run(ex, steps(10, 20, 30));
    expect(r.stopped).toBe("paused");
    expect(log).toEqual(['set_volume {"level":10}']);
    expect(s.events).toEqual([{ type: "paused", id: s.control.pausedId!, reason: "click", done: [], left: ["Set the volume to 10%", "Set the volume to 20%", "Set the volume to 30%"] }]);
  });

  test("the host's own latch (INTERRUPTED) pauses too", async () => {
    const s = setup();
    const { ex } = executor((_n, n) => (n === 2 ? { ok: false, code: "INTERRUPTED", message: "You took over.", retry: "safe" } : undefined));
    const r = await s.run(ex, steps(10, 20, 30));
    expect(r.stopped).toBe("paused");
    expect(s.events[0]).toMatchObject({ type: "paused", done: ["Set the volume to 10%"], left: ["Set the volume to 20%", "Set the volume to 30%"] });
  });

  test("each run starts by resetting the host (monitor.stop) and arms the monitor on each step's app", async () => {
    const s = setup();
    const { ex } = executor();
    await s.run(ex, clickPlan("Send"));
    expect(s.requests).toEqual(["monitor.stop", 'monitor.watch {"app":{"name":"Mail"},"clear":false}', "monitor.stop"]);
  });

  test("monitor lost during a run pauses it (fail safe); when idle or already paused it changes nothing", async () => {
    const s = setup();
    s.emitActivity("monitor-lost"); // idle: nothing
    expect(s.events).toEqual([]);
    const { ex } = executor((_n, n) => (n === 1 ? (s.emitActivity("monitor-lost"), undefined) : undefined));
    expect((await s.run(ex, steps(1, 2))).stopped).toBe("paused");
    const id = s.control.pausedId;
    s.emitActivity("monitor-lost"); // already paused: nothing
    expect(s.events).toHaveLength(1);
    expect(s.control.pausedId).toBe(id);
  });

  test("the target app quitting pauses the run; on Continue its controls can't be found, so nothing runs and it ends", async () => {
    const s = setup();
    // The first action completes and verifies, then the app quits.
    const { ex, log } = executor((_n, n) => (n === 1 ? (s.emitActivity("gone"), { ok: true, detail: "ok", verified: true }) : undefined));
    await s.run(ex, { steps: [{ action: "set_volume", args: { level: 5 } }, { action: "click", args: { app: "Mail", target: { name: "Gone" } } }] });
    expect(s.events[0]).toMatchObject({ type: "paused", reason: "gone" });
    const answer = await s.control.resume({ id: s.control.pausedId! });
    expect(answer.accepted).toBe(true);
    expect(log).toEqual(['set_volume {"level":5}']);
    expect(s.events.at(-1)).toMatchObject({ type: "ended", say: "Sorry, Mail isn’t open." });
  });
});

describe("Continue, Stop, expiry, duplicates and invalid ids", () => {
  const paused = async () => {
    const s = setup();
    // The first action completes and verifies, then the person acts: it is done, the rest waits.
    const ran = executor((_n, n) => (n === 1 ? (s.emitActivity("key"), { ok: true, detail: "ok", verified: true }) : undefined));
    await s.run(ran.ex, steps(10, 20, 30));
    return { s, ...ran, id: s.control.pausedId! };
  };

  test("Continue: only main clears the latch (monitor.stop), the rest runs, and the task ends", async () => {
    const { s, log, id } = await paused();
    const before = s.requests.filter((r) => r === "monitor.stop").length;
    const answer = await s.control.resume({ id });
    expect(answer.accepted).toBe(true);
    expect(s.requests.filter((r) => r === "monitor.stop").length).toBeGreaterThan(before);
    expect(s.requests.some((r) => r.includes('"clear":true'))).toBe(false); // nothing ever asks the host to clear from outside main's own reset
    expect(log).toEqual(['set_volume {"level":10}', 'set_volume {"level":20}', 'set_volume {"level":30}']);
    expect(s.events.map((e) => e.type)).toEqual(["paused", "resumed", "ended"]);
    expect(s.control.pausedId).toBeNull();
  });

  test("Stop is terminal: the task ends, the monitor is disarmed, and Continue afterwards is refused", async () => {
    const { s, log, id } = await paused();
    expect(s.control.stop({ id })).toEqual({ accepted: true });
    expect(s.events.at(-1)).toMatchObject({ type: "ended", id, say: "Okay, I stopped that task." });
    expect((await s.control.resume({ id })).accepted).toBe(false);
    expect(s.control.stop({ id }).accepted).toBe(false);
    expect(log).toHaveLength(1);
  });

  test("a wrong or unknown id is a no-op", async () => {
    const { s, log } = await paused();
    expect((await s.control.resume({ id: "00000000-0000-4000-8000-000000000000" })).accepted).toBe(false);
    expect(s.control.stop({ id: "00000000-0000-4000-8000-000000000000" }).accepted).toBe(false);
    expect(log).toHaveLength(1);
    expect(s.control.pausedId).not.toBeNull();
  });

  test("two Continues at once: exactly one is accepted, and nothing runs twice", async () => {
    const { s, log, id } = await paused();
    const [a, b] = await Promise.all([s.control.resume({ id }), s.control.resume({ id })]);
    expect([a.accepted, b.accepted].sort()).toEqual([false, true]);
    expect(log).toHaveLength(3);
    expect((await s.control.resume({ id })).accepted).toBe(false);
  });

  test("expiry: after 10 minutes the paused task is dropped and can never resume", async () => {
    const { s, log, id } = await paused();
    s.fireAll();
    expect(s.events.at(-1)).toMatchObject({ type: "ended", id, say: "That paused task expired, so I dropped it." });
    expect((await s.control.resume({ id })).accepted).toBe(false);
    expect(log).toHaveLength(1);
  });

  test("expiry is also enforced by the clock if the timer is late", async () => {
    let clock = 1_000;
    const s = setup({ now: () => clock });
    const { ex, log } = executor((_n, n) => (n === 1 ? (s.emitActivity("key"), undefined) : undefined));
    await s.run(ex, steps(1, 2));
    clock += PAUSE_EXPIRY_MS + 1;
    expect((await s.control.resume({ id: s.control.pausedId! })).accepted).toBe(false);
    expect(log).toHaveLength(1);
  });

  test("never resumes on its own: time passing does nothing but expire it", async () => {
    const { s, log } = await paused();
    await Bun.sleep(30);
    expect(log).toHaveLength(1);
    expect(s.events.map((e) => e.type)).toEqual(["paused"]);
  });

  test("one active checkpoint: a new task ends the paused one, whose id is then refused", async () => {
    const { s, id } = await paused();
    const { ex } = executor();
    await s.run(ex, steps(50));
    expect(s.events.find((e) => e.type === "ended")).toMatchObject({ id, say: "A new task started, so I dropped the paused one." });
    expect((await s.control.resume({ id })).accepted).toBe(false);
  });

  test("an uncertain step is asked about, never replayed: the event carries the question; 'redo' only on the user's answer", async () => {
    const s = setup();
    const { ex, log } = executor((_n, n) => (n === 1 ? (s.emitActivity("click"), { ok: false, code: "HOST_UNRESPONSIVE", message: "?", retry: "unsafe" }) : undefined));
    await s.run(ex, clickPlan("Send", "Archive"));
    expect(s.events[0]).toMatchObject({ type: "paused", question: "Did I click “Send” in Mail before you took over?" });
    const id = s.control.pausedId!;
    const ask = await s.control.resume({ id }); // no answer: it asks again, runs nothing
    expect(ask.accepted).toBe(true);
    expect(s.events.at(-1)).toMatchObject({ type: "paused", id, question: expect.stringContaining("Did I click “Send”") });
    expect(log.filter((l) => l.startsWith("click"))).toHaveLength(1);
    await s.control.resume({ id, uncertain: "happened" });
    expect(log.filter((l) => l.includes("Send"))).toHaveLength(1);
    expect(log.filter((l) => l.includes("Archive"))).toHaveLength(1);
    expect(s.events.at(-1)).toMatchObject({ type: "ended" });
  });
});

describe("Escape stays independent and wins", () => {
  test("Escape and activity in the same moment: cancelled, no checkpoint, monitor disarmed", async () => {
    const s = setup();
    const cancel = new AbortController();
    const { ex } = executor((_n, n) => (n === 1 ? (s.emitActivity("click"), cancel.abort(), undefined) : undefined));
    const r = await s.run(ex, steps(1, 2), cancel.signal);
    expect(r.stopped).toBe("cancelled");
    expect(s.control.pausedId).toBeNull();
    expect(s.events).toEqual([]);
    expect(s.requests.at(-1)).toBe("monitor.stop");
  });

  const resumedWithEscape = async (onExecute: (n: number, escape: AbortController, h: ReturnType<typeof fakeHost>) => ExecResult | void) => {
    const h = fakeHost();
    const t = timers();
    const events: AutomationEvent[] = [];
    const claims: string[] = [];
    let escape = new AbortController();
    const control = new CooperativeControl({
      host: h.host,
      emit: (e) => events.push(e),
      timers: t.timers,
      cancel: () => {
        escape = new AbortController();
        claims.push("claim");
        return { signal: escape.signal, release: () => claims.push("release") };
      },
    });
    const { ex, log } = executor((_n, n) => (n === 1 ? (h.emitActivity("click"), { ok: true, detail: "ok", verified: true }) : onExecute(n, escape, h)));
    await control.run({ catalog: CATALOG, executor: ex, confirm: async () => true, neverRead: [], signal: new AbortController().signal, plan: steps(1, 2, 3) });
    const id = control.pausedId!;
    const answer = await control.resume({ id });
    return { control, events, claims, log, id, answer };
  };

  test("Escape during a resumed run cancels it; Escape is released; the task ends and cannot be resumed again", async () => {
    const { control, events, claims, log, id, answer } = await resumedWithEscape((n, escape) => (n === 2 ? (escape.abort(), undefined) : undefined));
    expect(answer.result?.stopped).toBe("cancelled");
    expect(log).toHaveLength(2);
    expect(events.at(-1)).toMatchObject({ type: "ended", say: "Stopped." });
    expect(claims).toEqual(["claim", "release"]);
    expect((await control.resume({ id })).accepted).toBe(false);
  });

  test("during a resumed run, Escape and new activity in the same moment: Escape wins (cancelled, no new checkpoint)", async () => {
    const { control, claims, answer } = await resumedWithEscape((n, escape, h) => (n === 2 ? (h.emitActivity("key"), escape.abort(), undefined) : undefined));
    expect(answer.result?.stopped).toBe("cancelled");
    expect(control.pausedId).toBeNull();
    expect(claims).toEqual(["claim", "release"]);
  });

  test("Escape is released when a resumed run finishes normally or pauses again", async () => {
    const done = await resumedWithEscape(() => undefined);
    expect(done.answer.result?.stopped).toBe("finished");
    expect(done.claims).toEqual(["claim", "release"]);
    const again = await resumedWithEscape((n, _e, h) => (n === 2 ? (h.emitActivity("scroll"), { ok: true, detail: "ok", verified: true }) : undefined));
    expect(again.answer.result?.stopped).toBe("paused");
    expect(again.claims).toEqual(["claim", "release"]);
  });

});
