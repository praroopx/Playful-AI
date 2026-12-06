import { afterAll, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { AX_TARGET_BIN, HOST_BIN, HOST_TEST_BIN, buildHost } from "../../../native/build-host";
// These tests open a small "reze-host test target" window on screen. They run only when asked
// (`bun run test:host`), so a plain `bun test` never pops a window up on the user's screen (user, 2026-12-06).
const windows = process.env.REZE_WINDOW_TESTS === "1";

// Cooperative Control P1, on real processes: reze-host's activity monitor watching the harmless fixture window.
// A "change Reze did not cause" is made by the fixture itself (stdin "window" / "focus"); a person acting is stood
// in for by the test build's debug.activity. Nothing touches the user's apps, pointer or keyboard.
// Needs macOS and the Accessibility permission (skips without it; nothing is ever changed in System Settings).
const mac = process.platform === "darwin";
if (mac) await buildHost();

type Line = Record<string, unknown> & { id?: number; ok?: boolean; event?: string; result?: Record<string, unknown>; error?: { code: string; retry: string } };
function session(binary: string, env: Record<string, string> = {}) {
  const child = spawn(binary, [], { stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, ...env } });
  const lines: (Line & { _raw: string; _at: number })[] = [];
  const waiters: (() => void)[] = [];
  createInterface({ input: child.stdout! }).on("line", (raw) => {
    lines.push({ ...JSON.parse(raw), _raw: raw, _at: performance.now() });
    waiters.splice(0).forEach((w) => w());
  });
  let nextId = 1;
  const until = async (pred: () => boolean, ms = 5000) => {
    const end = performance.now() + ms;
    while (!pred()) {
      if (performance.now() > end) return false;
      await Promise.race([new Promise<void>((r) => waiters.push(r)), Bun.sleep(20)]);
    }
    return true;
  };
  return {
    child,
    events: () => lines.filter((l) => l.event === "activity"),
    async call(method: string, params?: unknown): Promise<Line> {
      const id = nextId++;
      child.stdin!.write(JSON.stringify({ id, method, ...(params === undefined ? {} : { params }) }) + "\n");
      await until(() => lines.some((l) => l.id === id));
      return lines.find((l) => l.id === id)!;
    },
    until,
    close: () => child.kill("SIGKILL"),
  };
}
function fixture() {
  const child = spawn(AX_TARGET_BIN, [], { stdio: ["pipe", "pipe", "ignore"] });
  const out: string[] = [];
  let pid = 0;
  const ready = new Promise<void>((resolve) =>
    createInterface({ input: child.stdout! }).on("line", (l) => {
      if (l.startsWith("ready ")) {
        pid = Number(l.split(" ")[1]);
        resolve();
      } else out.push(l);
    }),
  );
  return { child, ready, pid: () => pid, bumps: () => out.filter((l) => l.startsWith("bump ")).length, command: (c: string) => child.stdin!.write(c + "\n") };
}

const probe = mac ? session(HOST_BIN) : null;
const trusted = mac ? ((await probe!.call("ping")).result?.axTrusted as boolean) : false;
probe?.close();
const open: { close(): void }[] = [];
afterAll(() => open.forEach((o) => o.close()));

describe.skipIf(!mac || !trusted || !windows)("reze-host activity monitor (P1)", () => {
  const start = async (binary = HOST_BIN) => {
    const f = fixture();
    open.push({ close: () => f.child.kill() });
    await f.ready;
    await Bun.sleep(300);
    const h = session(binary);
    open.push(h);
    return { f, h };
  };
  const findBump = async (h: ReturnType<typeof session>, pid: number) =>
    ((await h.call("ax.find", { app: { pid }, scope: "app", role: "AXButton", name: "Bump", match: "exact" })).result!.matches as { id: string }[])[0]!.id;

  test("watch arms on a running app; a missing app or bad params are refused", async () => {
    const { f, h } = await start();
    expect(await h.call("monitor.watch", { app: { pid: f.pid() }, clear: true })).toMatchObject({ ok: true, result: { armed: true, pid: f.pid() } });
    expect(await h.call("monitor.watch", { app: { bundleId: "com.example.not-running" } })).toMatchObject({ ok: false, error: { code: "APP_NOT_RUNNING" } });
    expect(await h.call("monitor.watch", { app: { pid: f.pid() }, clear: "yes" })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(await h.call("monitor.stop")).toMatchObject({ ok: true, result: { armed: false } });
  });

  test("Reze's own actions (press, set value, raise) are not reported as a person acting", async () => {
    const { f, h } = await start();
    await h.call("monitor.watch", { app: { pid: f.pid() }, clear: true });
    const bump = await findBump(h, f.pid());
    for (let i = 0; i < 5; i++) expect(await h.call("ax.press", { element: bump })).toMatchObject({ ok: true });
    const fields = (await h.call("ax.find", { app: { pid: f.pid() }, scope: "app", role: "AXTextField" })).result!.matches as { id: string; secure?: boolean }[];
    expect(await h.call("ax.setValue", { element: fields.find((x) => !x.secure)!.id, value: "from reze" })).toMatchObject({ ok: true });
    const win = ((await h.call("ax.find", { app: { pid: f.pid() }, scope: "app", role: "AXWindow" })).result!.matches as { id: string }[])[0]!.id;
    expect(await h.call("ax.raise", { element: win })).toMatchObject({ ok: true });
    await Bun.sleep(400);
    expect(h.events()).toEqual([]);
    await h.until(() => f.bumps() === 5, 1000);
    expect(f.bumps()).toBe(5);
  });

  test("a change Reze did not cause is reported once, within 150 ms, and further changes stay silent", async () => {
    const { f, h } = await start();
    await h.call("monitor.watch", { app: { pid: f.pid() }, clear: true });
    const sent = performance.now();
    f.command("window");
    expect(await h.until(() => h.events().length > 0, 2000)).toBe(true);
    const latency = h.events()[0]!._at - sent;
    expect(latency).toBeLessThan(150);
    f.command("window");
    f.command("focus");
    await Bun.sleep(400);
    expect(h.events()).toHaveLength(1); // edge-triggered: one event per pause
    // Whichever change notification arrives first (a new window can fire "value" before "window").
    expect(["window", "value", "focus", "app"]).toContain(h.events()[0]!.kind as string);
  });

  test("after a person acts, mutating requests are refused (INTERRUPTED, safe) until cleared; reads still work", async () => {
    const { f, h } = await start();
    await h.call("monitor.watch", { app: { pid: f.pid() }, clear: true });
    const bump = await findBump(h, f.pid());
    f.command("window");
    await h.until(() => h.events().length > 0, 2000);
    expect(await h.call("ax.press", { element: bump })).toMatchObject({ ok: false, error: { code: "INTERRUPTED", retry: "safe" } });
    expect(await h.call("script.run", { template: "volume.get" })).toMatchObject({ ok: false, error: { code: "INTERRUPTED" } });
    expect(await h.call("apps.frontmost")).toMatchObject({ ok: true });
    expect(await h.call("ax.find", { app: { pid: f.pid() }, scope: "app", role: "AXButton", name: "Bump" })).toMatchObject({ ok: true });
    await Bun.sleep(200);
    expect(f.bumps()).toBe(0); // the refused press never happened
    await h.call("monitor.watch", { app: { pid: f.pid() }, clear: true }); // the user's Continue
    expect(await h.call("ax.press", { element: bump })).toMatchObject({ ok: true });
    await h.until(() => f.bumps() === 1, 1000);
    expect(f.bumps()).toBe(1);
  });

  test("nothing is reported while not armed", async () => {
    const { f, h } = await start();
    await h.call("monitor.watch", { app: { pid: f.pid() }, clear: true });
    await h.call("monitor.stop");
    f.command("window");
    await Bun.sleep(400);
    expect(h.events()).toEqual([]);
  });

  test("the target quitting while armed is reported as gone", async () => {
    const { f, h } = await start();
    await h.call("monitor.watch", { app: { pid: f.pid() }, clear: true });
    f.child.kill();
    expect(await h.until(() => h.events().length > 0, 3000)).toBe(true);
    expect(h.events()[0]).toMatchObject({ kind: "gone" });
  });

  test("every activity event has exactly {event, kind, at}: an allowed kind, time rounded to 100 ms, under 120 bytes (test build)", async () => {
    const { f, h } = await start(HOST_TEST_BIN);
    const kinds = ["focus", "window", "value", "app", "click", "scroll", "key", "gone", "secure-input", "screen-locked", "sleep", "session"];
    for (const kind of kinds) {
      await h.call("monitor.watch", { app: { pid: f.pid() }, clear: true });
      expect(await h.call("debug.activity", { kind })).toMatchObject({ ok: true });
    }
    const events = h.events();
    expect(events.map((e) => e.kind)).toEqual(kinds);
    for (const e of events) {
      expect(Object.keys(JSON.parse(e._raw)).sort()).toEqual(["at", "event", "kind"]);
      expect((e.at as number) % 100).toBe(0);
      expect(e._raw.length).toBeLessThan(120);
    }
    expect(await h.call("debug.activity", { kind: "keylogger" })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
  });

  // P3 closure, option C. The counters date an input to the start of its ~500 ms tick, so the age read at the
  // update is ~0.5 s whatever the true time (measured on real and synthetic clicks). Armed at t = 10 000 ms here.
  test("pre-arm rule: a counter tick that began before arming is ignored only when the target was behind at arming", async () => {
    const h = session(HOST_TEST_BIN);
    open.push(h);
    const ignored = async (ageMs: number, nowMs: number, frontAtArm: boolean) =>
      ((await h.call("debug.beforeArming", { ageMs, nowMs, armedAtMs: 10_000, frontAtArm })).result as { ignored: boolean }).ignored;
    // The person typed into the notch 50 ms before arming; the tick shows it at 10 300 ms, dated 9 800 ms.
    expect(await ignored(500, 10_300, false)).toBe(true);
    // The same reading with the target in front: still a pause (a false pause is safe, a missed person is not).
    expect(await ignored(500, 10_300, true)).toBe(false);
    // A tick that began after arming is always a person, wherever the target was.
    expect(await ignored(500, 10_700, false)).toBe(false);
    expect(await ignored(500, 10_505, false)).toBe(false); // within the 10 ms slack: counted
  });

  test("the shipped binary has no debug.beforeArming", async () => {
    const h = session(HOST_BIN);
    open.push(h);
    expect(await h.call("debug.beforeArming", { ageMs: 500, nowMs: 10_300, armedAtMs: 10_000, frontAtArm: false })).toMatchObject({ ok: false, error: { code: "UNKNOWN_METHOD" } });
  });

  test("the shipped binary has no debug.activity", async () => {
    const { h } = await start();
    expect(await h.call("debug.activity", { kind: "click" })).toMatchObject({ ok: false, error: { code: "UNKNOWN_METHOD" } });
  });

  test("without Accessibility the monitor refuses to arm (fail closed; test build)", async () => {
    const { f } = await start();
    const h = session(HOST_TEST_BIN, { REZE_TEST_UNTRUSTED: "1" });
    open.push(h);
    expect(await h.call("monitor.watch", { app: { pid: f.pid() } })).toMatchObject({ ok: false, error: { code: "ACCESSIBILITY_DENIED" } });
  });
});
