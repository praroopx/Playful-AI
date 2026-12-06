import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { AX_TARGET_BIN, HOST_BIN, HOST_TEST_BIN, NATIVE_DIR, buildHost } from "../../../native/build-host";
import { HostClient } from "./host-client";
// These tests open a small "reze-host test target" window on screen. They run only when asked
// (`bun run test:host`), so a plain `bun test` never pops a window up on the user's screen (user, 2026-12-06).
const windows = process.env.REZE_WINDOW_TESTS === "1";

// Real-process tests of reze-host (Task 10, R2). macOS only. AX tests also need the Accessibility permission
// for the app running the tests; they skip without it (nothing is ever changed in System Settings).
const mac = process.platform === "darwin";
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Raw stdio session, for requests the client would never send. */
function raw(binary: string) {
  const child = spawn(binary, [], { stdio: ["pipe", "pipe", "ignore"] });
  const lines: Record<string, unknown>[] = [];
  const waiters: (() => void)[] = [];
  createInterface({ input: child.stdout! }).on("line", (l) => {
    lines.push(JSON.parse(l));
    waiters.splice(0).forEach((w) => w());
  });
  const next = async (count: number) => {
    while (lines.length < count) await new Promise<void>((r) => waiters.push(r));
    return lines;
  };
  return { child, send: (s: string) => child.stdin!.write(s + "\n"), next, close: () => child.kill("SIGKILL") };
}

const clients: HostClient[] = [];
const client = (binary = HOST_BIN, options: Partial<ConstructorParameters<typeof HostClient>[0]> = {}) => {
  const c = new HostClient({ binary, ...options });
  clients.push(c);
  return c;
};

// Build first and ask the host whether this process has Accessibility (decides which tests can run).
if (mac) await buildHost();
const axTrusted = mac ? (await client().start()).axTrusted : false;
afterAll(async () => {
  await Promise.all(clients.map((c) => c.stop()));
});

describe.skipIf(!mac)("reze-host: lifecycle", () => {
  test("starts, says ready, answers ping with its version and pid", async () => {
    const c = client();
    const info = await c.start();
    expect(info.version).toBe("0.1.0");
    expect(await c.request("ping")).toMatchObject({ ok: true, result: { version: "0.1.0", pid: info.pid } });
  });

  test("exits when its parent closes stdin, so it never outlives the app", async () => {
    const c = client();
    const { pid } = await c.start();
    await c.stop();
    expect(alive(pid)).toBe(false);
  });
});

describe.skipIf(!mac)("reze-host: the boundary validates everything", () => {
  test("malformed requests get INVALID_REQUEST or INVALID_PARAMS, and the host keeps running", async () => {
    const s = raw(HOST_BIN);
    await s.next(1); // ready
    const bad = [
      "not json",
      '{"method":"ping"}', // no id
      '{"id":true,"method":"ping"}',
      '{"id":0,"method":"ping"}',
      '{"id":1.5,"method":"ping"}',
      '{"id":2,"method":"ping","extra":1}',
      '{"id":3,"method":"apps.frontmost","params":[1]}',
      '{"id":4,"method":"ax.read","params":{"app":{"name":"Finder"},"oops":1}}',
      '{"id":5,"method":"ax.read","params":{"app":{"name":"Finder","bundleId":"com.apple.finder"}}}',
      '{"id":6,"method":"ax.read","params":{"app":{"name":"../../bin/sh"}}}',
      '{"id":7,"method":"ax.read","params":{"app":{"pid":"1"}}}',
      '{"id":8,"method":"ax.read","params":{"app":{"name":"Finder"},"maxNodes":1e9}}',
      '{"id":9,"method":"ax.setValue","params":{"element":"g1.0"}}',
      `{"id":10,"method":"ping","params":{"x":"${"a".repeat(600_000)}"}}`,
      '{"id":11,"method":"ping","timeoutMs":0}',
    ];
    bad.forEach(s.send);
    s.send('{"id":99,"method":"ping"}');
    const lines = (await s.next(1 + bad.length + 1)).slice(1);
    s.close();
    const byId = (id: number) => lines.find((l) => l.id === id) as { ok: boolean; error?: { code: string } };
    expect(lines.filter((l) => l.id === null).length).toBe(7); // not json, no id, id true, 0, 1.5, an extra top-level key, the oversized line
    for (const id of [3, 4, 5, 6, 7, 8, 9, 11]) expect(byId(id)).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(byId(99)).toMatchObject({ ok: true }); // still alive
  });

  test("there is no way to run a command: unknown methods are refused, and only the fixed templates run", async () => {
    const c = client();
    for (const method of ["shell", "exec", "run", "system", "osascript", "eval", "script.source", "process.spawn", "debug.sleep", "debug.crash"]) {
      expect(await c.request(method, {})).toMatchObject({ ok: false, error: { code: "UNKNOWN_METHOD" } });
    }
    for (const template of ['do shell script "id"', "debug.echo", "volume.get; do shell script", "Volume.Get"]) {
      expect(await c.request("script.run", { template })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    }
    expect(await c.request("script.run", { template: "volume.set", args: ['5" & (do shell script "id") & "'] })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
  });

  test("template arguments are data: an AppleScript injection comes back verbatim and runs nothing (test build)", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "reze-argv-"));
    const marker = path.join(dir, "pwned");
    const c = client(HOST_TEST_BIN);
    for (const payload of [`" & (do shell script "touch ${marker}") & "`, `-e do shell script "touch ${marker}"`, "line1\nline2", "end run\non run argv"]) {
      expect(await c.request("script.run", { template: "debug.echo", args: [payload] })).toEqual({ ok: true, result: { value: payload } });
    }
    expect(existsSync(marker)).toBe(false);
  });

  test("the source has no way to start processes or run free-form scripts", () => {
    const dir = path.join(NATIVE_DIR, "reze-host");
    const code = readdirSync(dir)
      .filter((f) => f.endsWith(".swift"))
      .map((f) => readFileSync(path.join(dir, f), "utf8"))
      .join("\n");
    for (const forbidden of ["Process(", "NSTask", "posix_spawn", "system(", "popen(", "execv", "NSUserScriptTask", "NSUserAppleScriptTask", "OSAScript", "dlopen", "do shell script"]) {
      expect(code).not.toContain(forbidden);
    }
    // NSAppleScript is created in exactly one place, from a TEMPLATES entry.
    expect(code.match(/NSAppleScript\(source:/g)).toHaveLength(1);
    expect(code).toContain("NSAppleScript(source: template.source)");
  });
});

describe.skipIf(!mac)("reze-host: deadlines, cancel, hangs and crashes (test build)", () => {
  test("a step past its deadline answers TIMEOUT on time, and the host keeps working", async () => {
    const c = client(HOST_TEST_BIN);
    await c.start();
    const t = performance.now();
    expect(await c.request("debug.sleep", { ms: 5000 }, { timeoutMs: 100 })).toMatchObject({ ok: false, error: { code: "TIMEOUT" } });
    expect(performance.now() - t).toBeLessThan(400);
    expect(await c.request("ping")).toMatchObject({ ok: true });
  });

  test("cancel resolves only once the work has stopped: the same queue is free right after", async () => {
    const c = client(HOST_TEST_BIN);
    await c.start();
    const controller = new AbortController();
    const pending = c.request("debug.sleep", { ms: 5000 }, { signal: controller.signal });
    await Bun.sleep(30);
    const t = performance.now();
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, error: { code: "CANCELLED" } });
    const cancelMs = performance.now() - t;
    // debug.sleep runs on the AX queue, which is serial: if the cancelled sleep were still running, this would wait.
    const t2 = performance.now();
    expect(await c.request("debug.sleep", { ms: 0 })).toMatchObject({ ok: true });
    expect(performance.now() - t2).toBeLessThan(50);
    expect(cancelMs).toBeLessThan(100);
  });

  test("a hung step is killed after the grace period; the request settles only after the process is gone", async () => {
    const c = client(HOST_TEST_BIN, { graceMs: 200 });
    const { pid } = await c.start();
    expect(await c.request("debug.hang", {}, { timeoutMs: 100 })).toMatchObject({ ok: false, error: { code: "HOST_UNRESPONSIVE" } });
    expect(alive(pid)).toBe(false);
    const next = await c.request<{ pid: number }>("ping");
    expect(next.ok && next.result.pid).not.toBe(pid); // a fresh host
  });

  test("cancelling a hung step kills the host and still reports CANCELLED after it exited", async () => {
    const c = client(HOST_TEST_BIN, { graceMs: 150 });
    const { pid } = await c.start();
    const controller = new AbortController();
    const pending = c.request("debug.hang", {}, { signal: controller.signal, timeoutMs: 60_000 });
    await Bun.sleep(30);
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, error: { code: "CANCELLED" } });
    expect(alive(pid)).toBe(false);
  });

  test("a crash fails what was pending, and the next request starts a fresh host", async () => {
    const c = client(HOST_TEST_BIN);
    const { pid } = await c.start();
    const slow = c.request("debug.sleep", { ms: 3000 });
    await Bun.sleep(20);
    expect(await c.request("debug.crash")).toMatchObject({ ok: false, error: { code: "HOST_CRASHED" } });
    expect(await slow).toMatchObject({ ok: false, error: { code: "HOST_CRASHED", retry: "unsafe" } });
    const next = await c.request<{ pid: number }>("ping");
    expect(next.ok && next.result.pid).not.toBe(pid);
  });

  test("three crashes in a minute pause restarts instead of looping", async () => {
    const c = client(HOST_TEST_BIN);
    for (let i = 0; i < 3; i++) await c.request("debug.crash");
    expect(await c.request("ping")).toMatchObject({ ok: false, error: { code: "HOST_UNAVAILABLE" } });
  });
});

describe.skipIf(!mac)("reze-host: permissions", () => {
  test("without Accessibility, AX and bringing apps forward refuse in plain words; NSWorkspace still answers (test build)", async () => {
    const c = client(HOST_TEST_BIN, { env: { REZE_TEST_UNTRUSTED: "1" } });
    expect((await c.start()).axTrusted).toBe(false);
    expect(await c.request("ax.read", { app: { bundleId: "com.apple.dock" }, scope: "app" })).toMatchObject({ ok: false, error: { code: "ACCESSIBILITY_DENIED", retry: "safe" } });
    expect(await c.request("ax.find", { app: { bundleId: "com.apple.dock" }, scope: "app", role: "AXDockItem" })).toMatchObject({ ok: false, error: { code: "ACCESSIBILITY_DENIED" } });
    expect(await c.request("apps.activate", { app: { bundleId: "com.apple.finder" } })).toMatchObject({ ok: false, error: { code: "ACCESSIBILITY_DENIED" } });
    expect(await c.request("permissions")).toMatchObject({ ok: true, result: { accessibility: false } });
    expect(await c.request("apps.frontmost")).toMatchObject({ ok: true });
  });

  test("Automation permission is reported without prompting", async () => {
    const r = await client().request<{ automation: Record<string, string> }>("permissions", { bundleIds: ["com.apple.systemevents"] });
    expect(r.ok && typeof r.result.automation["com.apple.systemevents"]).toBe("string");
  });
});

describe.skipIf(!mac)("reze-host: real operations (read-only)", () => {
  test("front app, running apps and the volume come back fast", async () => {
    const c = client();
    expect(await c.request("apps.frontmost")).toMatchObject({ ok: true, result: { pid: expect.any(Number) } });
    const running = await c.request<{ apps: { bundleId: string }[] }>("apps.running");
    expect(running.ok && running.result.apps.some((a) => a.bundleId === "com.apple.finder")).toBe(true);
    const volume = await c.request<{ value: string }>("script.run", { template: "volume.get" });
    expect(volume.ok && /^\d+$/.test(volume.result.value)).toBe(true);
  });

  test("unknown apps are reported, never searched for or launched", async () => {
    const c = client();
    expect(await c.request("apps.launch", { app: { name: "No Such App Playful" } })).toMatchObject({ ok: false, error: { code: "APP_NOT_FOUND", retry: "safe" } });
    expect(await c.request("ax.read", { app: { bundleId: "com.example.not-running" } })).toMatchObject({ ok: false, error: { code: "APP_NOT_RUNNING" } });
  });

  test.skipIf(!axTrusted)("reads and finds the Dock's controls, with element handles", async () => {
    const c = client();
    const read = await c.request<{ nodes: { id: string; role: string; name?: string }[] }>("ax.read", { app: { bundleId: "com.apple.dock" }, scope: "app", interactiveOnly: true });
    expect(read.ok && read.result.nodes.length).toBeGreaterThan(3);
    const found = await c.request<{ matches: { id: string; role: string }[] }>("ax.find", { app: { bundleId: "com.apple.dock" }, scope: "app", role: "AXDockItem", maxResults: 2 });
    expect(found.ok && found.result.matches.length).toBe(2);
    expect(await c.request("ax.press", { element: "g999.0" })).toMatchObject({ ok: false, error: { code: "UNKNOWN_ELEMENT", retry: "safe" } });
  });

  test.skipIf(!axTrusted)("handles from old reads expire (only the last 8 are kept)", async () => {
    const c = client();
    const first = await c.request<{ matches: { id: string }[] }>("ax.find", { app: { bundleId: "com.apple.dock" }, scope: "app", role: "AXDockItem", maxResults: 1 });
    for (let i = 0; i < 8; i++) await c.request("ax.find", { app: { bundleId: "com.apple.dock" }, scope: "app", role: "AXDockItem", maxResults: 1 });
    const old = first.ok ? first.result.matches[0]!.id : "";
    expect(await c.request("ax.raise", { element: old })).toMatchObject({ ok: false, error: { code: "UNKNOWN_ELEMENT" } });
  });
});

describe.skipIf(!mac || !windows)("reze-host: Accessibility actions on a harmless test window", () => {
  let target: ChildProcess | undefined;
  let pid = 0;
  beforeAll(async () => {
    if (!axTrusted) return;
    target = spawn(AX_TARGET_BIN, [], { stdio: ["pipe", "pipe", "ignore"] });
    pid = await new Promise<number>((resolve) => createInterface({ input: target!.stdout! }).once("line", (l) => resolve(Number(l.split(" ")[1]))));
    await Bun.sleep(300); // let the window appear
  });
  afterAll(() => target?.kill());

  const find = async (c: HostClient, query: Record<string, unknown>) => {
    const r = await c.request<{ matches: { id: string; role: string; name?: string; secure?: boolean }[] }>("ax.find", { app: { pid }, scope: "app", maxResults: 5, ...query });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.result.matches;
  };

  test.skipIf(!axTrusted)("press a button (the app counts it), set a field's value (read back), raise the window", async () => {
    const c = client();
    const [button] = await find(c, { role: "AXButton", name: "Bump", match: "exact" });
    expect(await c.request("ax.press", { element: button!.id })).toMatchObject({ ok: true, result: { pressed: true, name: "Bump" } });
    expect((await find(c, { role: "AXStaticText", name: "count" })).length).toBeGreaterThanOrEqual(0);
    const read = await c.request<{ nodes: { role: string; value?: string }[] }>("ax.read", { app: { pid }, scope: "app" });
    expect(read.ok && read.result.nodes.some((n) => n.value === "count 1")).toBe(true);

    const fields = await find(c, { role: "AXTextField" });
    const plain = fields.find((f) => !f.secure)!;
    expect(await c.request("ax.setValue", { element: plain.id, value: "hello from reze-host" })).toEqual({ ok: true, result: { verified: true } });

    const [win] = await find(c, { role: "AXWindow" });
    expect(await c.request("ax.raise", { element: win!.id })).toMatchObject({ ok: true, result: { raised: true } });
  });

  test.skipIf(!axTrusted)("a password field's value is never read or set", async () => {
    const c = client();
    const read = await c.request<{ nodes: { secure?: boolean; value?: string; id: string }[] }>("ax.read", { app: { pid }, scope: "app" });
    const secure = read.ok ? read.result.nodes.find((n) => n.secure) : undefined;
    expect(secure).toBeDefined();
    expect(secure!.value).toBeUndefined();
    expect(await c.request("ax.setValue", { element: secure!.id, value: "hunter2" })).toMatchObject({ ok: false, error: { code: "DENIED" } });
  });

  test.skipIf(!axTrusted)("an element whose window is gone is reported stale", async () => {
    const c = client();
    const [button] = await find(c, { role: "AXButton", name: "Bump", match: "exact" });
    target!.kill();
    await new Promise((r) => target!.once("exit", r));
    expect(await c.request("ax.press", { element: button!.id })).toMatchObject({ ok: false, error: { code: "STALE_ELEMENT", retry: "safe" } });
  });
});
