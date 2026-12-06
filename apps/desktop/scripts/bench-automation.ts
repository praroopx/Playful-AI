/**
 * `bun run bench:automation`: timings of the desktop-automation engine on this Mac (Task 10, R1).
 *
 * Read-only by design: it reads the Dock, Finder's menu bar, the volume and the front app, runs no-op scripts and
 * the agent loop with fakes; it never changes the volume, focus, windows or files (checked before and after).
 * Writes bench/latest.json. Flags:
 *   --update-baseline   also write bench/baseline.json (commit it to move the gate)
 *   --check             exit 1 when a p50 is >1.2x the baseline and >2 ms slower, or a metric disappeared
 * Needs macOS and the Accessibility permission for the app that runs it (agent-desktop's reads).
 */
import { CATALOG, type NextStep, runTask } from "@desktop-agent/agent-core";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ACTING_PROMPT } from "../electron/brain/conversation";
import { catalogTools } from "../electron/brain/planner";
import { runCommand } from "../electron/automation/run";
import { agentDesktopBinary } from "../electron/automation/macos/executor";
import { HostClient } from "../electron/automation/macos/host-client";
import { HOST_BIN, HOST_TEST_BIN, buildHost } from "../native/build-host";
import { type Metric, type Report, type Size, compare, summarize } from "./bench/stats";

if (process.platform !== "darwin") {
  console.log("- skipped: the automation benchmarks need macOS");
  process.exit(0);
}
const args = new Set(process.argv.slice(2));
const benchDir = path.join(import.meta.dir, "..", "bench");
const live = () => new AbortController().signal;
const home = mkdtempSync(path.join(os.tmpdir(), "playful-bench-")); // agent-desktop's state, private and thrown away
const ad = agentDesktopBinary(home);
const adEnv = { AGENT_DESKTOP_MACOS_HELPER_PATH: ad.helper, AGENT_DESKTOP_HOME: home };

/** Runs a program; any failure stops the run, because a broken call would time the wrong thing. */
async function exec(file: string, argv: string[], env?: Record<string, string>): Promise<string> {
  const result = await runCommand(file, argv, live(), { env, timeoutMs: 20_000 });
  if (!result.ok) throw new Error(`${file} ${argv.join(" ")} failed (${result.kind}): ${result.stderr || result.stdout || ""}`.slice(0, 400));
  return result.stdout;
}
const osa = (source: string, lang?: "JavaScript") => exec("osascript", [...(lang ? ["-l", lang] : []), "-e", source]);
const desktop = async (...argv: string[]) => {
  const out = await exec(ad.binary, argv, adEnv);
  if (!(JSON.parse(out) as { ok: boolean }).ok) throw new Error(`agent-desktop ${argv[0]} answered ok:false: ${out.slice(0, 300)}`);
};

type Bench = { id: string; label: string; n: number; target?: number; run: () => Promise<unknown> };

// R2: the same operations through reze-host. One fresh host, NOT warmed up, so each metric's `first` is a cold call.
await buildHost();
const host = new HostClient({ binary: HOST_BIN });
const testHost = new HostClient({ binary: HOST_TEST_BIN });
async function call(method: string, params?: unknown): Promise<Record<string, unknown>> {
  const r = await host.request(method, params);
  if (!r.ok) throw new Error(`reze-host ${method} failed: ${r.error.code} ${r.error.message}`);
  return r.result;
}
const DOCK = { app: { bundleId: "com.apple.dock" }, scope: "app", interactiveOnly: true };
const FINDER_MENUBAR = { app: { bundleId: "com.apple.finder" }, scope: "menubar", interactiveOnly: true };
const FRONT = 'tell application "System Events" to get name of first application process whose frontmost is true';
const VOLUME = "output volume of (get volume settings)";

// Targets are the proposal's (section 7), shown beside today's numbers; R2+ must meet them.
const BENCHES: Bench[] = [
  { id: "spawn.floor", label: "spawn floor (/usr/bin/true)", n: 30, run: () => exec("/usr/bin/true", []) },
  { id: "native.osascript.noop", label: "osascript, no-op AppleScript", n: 20, run: () => osa("return 1") },
  { id: "native.jxa.noop", label: "osascript, no-op JXA", n: 20, run: () => osa("1", "JavaScript") },
  { id: "native.osascript.frontmost", label: "osascript, System Events front app", n: 15, target: 30, run: () => osa(FRONT) },
  { id: "native.osascript.volume", label: "osascript, read output volume", n: 15, target: 30, run: () => osa(VOLUME) },
  { id: "native.open-Ra", label: "open -Ra Finder (open_app's app check)", n: 10, run: () => exec("open", ["-Ra", "Finder"]) },
  { id: "native.mdfind", label: "mdfind in home (find_in_finder)", n: 5, run: () => exec("mdfind", ["-onlyin", os.homedir(), "-name", "zzq-playful-bench-none"]) },
  { id: "ax.agent-desktop.spawn", label: "agent-desktop version (spawn)", n: 15, run: () => desktop("version") },
  { id: "ax.agent-desktop.list-apps", label: "agent-desktop list-apps", n: 10, run: () => desktop("list-apps") },
  { id: "ax.agent-desktop.read.dock", label: "agent-desktop read Dock (20 nodes)", n: 10, target: 60, run: () => desktop("snapshot", "--app", "Dock", "--surface", "dock", "-i", "--compact") },
  {
    id: "ax.agent-desktop.read.finder-menubar",
    label: "agent-desktop read Finder menu bar (~320 nodes)",
    n: 10,
    target: 60,
    run: () => desktop("snapshot", "--app", "Finder", "--surface", "menubar", "-i", "--compact"),
  },
  { id: "ax.agent-desktop.find.dock", label: "agent-desktop find a Dock button (resolve)", n: 10, target: 50, run: () => desktop("find", "--app", "Dock", "--role", "button") },
  {
    id: "core.loop.3-steps",
    label: "agent-core runTask, 3 steps, fakes (engine overhead)",
    n: 200,
    run: () => {
      const plans: NextStep[] = [
        { type: "act", action: "open_app", args: { app: "A" } },
        { type: "act", action: "set_volume", args: { level: 10 } },
        { type: "act", action: "read_app", args: { app: "A" } },
        { type: "finish", say: "Done." },
      ];
      let i = 0;
      return runTask({
        catalog: CATALOG,
        planner: { next: async () => plans[i++]! },
        executor: { execute: async () => ({ ok: true, detail: "ok" }) },
        confirm: async () => true,
        neverRead: ["1Password"],
        signal: live(),
      });
    },
  },
  {
    id: "cancel.running-step",
    label: "Escape: abort a running step until its process has exited",
    n: 10,
    target: 100,
    // runCommand's mechanism (execFile + abort signal), timed to the child's exit: its callback fires before the
    // process is gone (found while building R1), so timing the promise alone would flatter it.
    run: () =>
      new Promise<number>((resolve, reject) => {
        const controller = new AbortController();
        const child = execFile("osascript", ["-e", "delay 5"], { signal: controller.signal }, () => {});
        let t = 0;
        child.on("exit", () => (t ? resolve(performance.now() - t) : reject(new Error("the step ended before it was aborted"))));
        setTimeout(() => {
          t = performance.now();
          controller.abort();
        }, 30);
      }),
  },
  {
    id: "host.start",
    label: "reze-host: spawn until ready (cold start)",
    n: 10,
    run: async () => {
      const c = new HostClient({ binary: HOST_BIN });
      const t = performance.now();
      await c.start();
      const ms = performance.now() - t;
      await c.stop();
      return ms;
    },
  },
  { id: "host.ping", label: "reze-host: ping round trip (floor)", n: 50, run: () => call("ping") },
  { id: "host.frontmost", label: "reze-host: front app (NSWorkspace)", n: 50, target: 30, run: () => call("apps.frontmost") },
  { id: "host.volume", label: "reze-host: read volume (compiled AppleScript)", n: 30, target: 30, run: () => call("script.run", { template: "volume.get" }) },
  { id: "host.read.dock", label: "reze-host: read Dock (AX)", n: 20, target: 60, run: () => call("ax.read", DOCK) },
  { id: "host.read.finder-menubar", label: "reze-host: read Finder menu bar (AX)", n: 20, target: 60, run: () => call("ax.read", FINDER_MENUBAR) },
  { id: "host.find.dock", label: "reze-host: find a Dock item (resolve)", n: 20, target: 50, run: () => call("ax.find", { app: { bundleId: "com.apple.dock" }, scope: "app", role: "AXDockItem", maxResults: 1 }) },
  {
    id: "host.cancel",
    label: "reze-host: Escape → cancelled step confirmed stopped",
    n: 10,
    target: 100,
    run: async () => {
      const controller = new AbortController();
      const pending = testHost.request("debug.sleep", { ms: 5000 }, { signal: controller.signal });
      await Bun.sleep(30);
      const t = performance.now();
      controller.abort();
      const r = await pending;
      if (r.ok || r.error.code !== "CANCELLED") throw new Error("the step was not cancelled");
      return performance.now() - t;
    },
  },
];
const TIMED_RESULT = new Set(["cancel.running-step", "host.start", "host.cancel"]); // these return their own measurement

const tokens = (text: string) => Math.round(text.length / 4); // shortcut: chars/4; R3 counts real tokens from the API
const toolsJson = JSON.stringify(catalogTools(CATALOG).map((t) => ({ type: "function", function: t })));
const SIZES: Record<string, Size> = {
  "model.acting-prompt": { label: "acting system prompt, sent on every call (≈ chars/4)", unit: "tokens", value: tokens(ACTING_PROMPT) },
  "model.tools": { label: "catalog tool schemas, sent on every call (≈ chars/4)", unit: "tokens", value: tokens(toolsJson) },
  "model.fixed-per-call": { label: "fixed payload per Groq call (≈ chars/4)", unit: "tokens", value: tokens(ACTING_PROMPT) + tokens(toolsJson) },
};

async function main() {
  const started = performance.now();
  const before = { front: await osa(FRONT), volume: await osa(VOLUME) };
  const metrics: Record<string, Metric> = {};
  for (const bench of BENCHES) {
    const times: number[] = [];
    for (let i = 0; i <= bench.n; i++) {
      const t = performance.now();
      const value = await bench.run();
      times.push(typeof value === "number" && TIMED_RESULT.has(bench.id) ? value : performance.now() - t);
    }
    metrics[bench.id] = summarize(bench.label, times, bench.target);
    const m = metrics[bench.id]!;
    const verdict = m.target === undefined ? "" : m.p50 <= m.target ? "  meets target" : `  target ≤ ${m.target}`;
    console.log(`${bench.id.padEnd(38)} p50 ${m.p50.toFixed(2).padStart(8)}  p90 ${m.p90.toFixed(2).padStart(8)}  first ${m.first.toFixed(1).padStart(7)} ms${verdict}`);
  }
  // Coverage: how many controls each engine finds in the same place (interactive only).
  const adNodes = async (...argv: string[]) => (JSON.stringify(JSON.parse(await exec(ad.binary, argv, adEnv))).match(/"ref_id"/g) ?? []).length;
  const hostNodes = async (params: unknown) => ((await call("ax.read", params)).nodes as unknown[]).length;
  SIZES["coverage.dock.agent-desktop"] = { label: "Dock controls found by agent-desktop", unit: "nodes", value: await adNodes("snapshot", "--app", "Dock", "--surface", "dock", "-i", "--compact") };
  SIZES["coverage.dock.host"] = { label: "Dock controls found by reze-host", unit: "nodes", value: await hostNodes(DOCK) };
  SIZES["coverage.finder-menubar.agent-desktop"] = { label: "Finder menu bar controls found by agent-desktop", unit: "nodes", value: await adNodes("snapshot", "--app", "Finder", "--surface", "menubar", "-i", "--compact") };
  SIZES["coverage.finder-menubar.host"] = { label: "Finder menu bar controls found by reze-host", unit: "nodes", value: await hostNodes(FINDER_MENUBAR) };
  await host.stop();
  await testHost.stop();
  for (const [id, s] of Object.entries(SIZES)) console.log(`${id.padEnd(38)} ${String(s.value).padStart(6)} ${s.unit}`);
  const after = { front: await osa(FRONT), volume: await osa(VOLUME) };

  const report: Report = {
    version: 1,
    createdAt: new Date().toISOString(),
    machine: {
      cpu: await exec("sysctl", ["-n", "machdep.cpu.brand_string"]),
      os: `macOS ${await exec("sw_vers", ["-productVersion"])}`,
      arch: process.arch,
    },
    metrics,
    sizes: SIZES,
  };
  mkdirSync(benchDir, { recursive: true });
  await Bun.write(path.join(benchDir, "latest.json"), JSON.stringify(report, null, 2) + "\n");
  if (args.has("--update-baseline")) await Bun.write(path.join(benchDir, "baseline.json"), JSON.stringify(report, null, 2) + "\n");

  const seconds = (performance.now() - started) / 1000;
  console.log(`\n${Object.keys(metrics).length} metrics in ${seconds.toFixed(1)} s → bench/latest.json${args.has("--update-baseline") ? " and bench/baseline.json" : ""}`);
  // Read-only check: the user's volume and front app are as they were (the user may have switched apps meanwhile).
  console.log(before.volume === after.volume ? `✓ volume unchanged (${after.volume})` : `✗ volume changed: ${before.volume} → ${after.volume}`);
  console.log(before.front === after.front ? `✓ front app unchanged (${after.front})` : `! front app changed: ${before.front} → ${after.front} (by the user, or a bug)`);

  const baselineFile = Bun.file(path.join(benchDir, "baseline.json"));
  if (!(await baselineFile.exists())) return before.volume === after.volume ? 0 : 1;
  const result = compare(report, (await baselineFile.json()) as Report);
  if (result.machineMismatch) console.log("! the baseline is from another CPU: not compared");
  for (const r of result.regressions) console.log(`✗ regression ${r.id}: p50 ${r.baseline} → ${r.now} ms`);
  for (const id of result.missing) console.log(`✗ metric missing since the baseline: ${id}`);
  if (result.ok && !result.machineMismatch) console.log("✓ no regressions against bench/baseline.json");
  return (args.has("--check") && !result.ok) || before.volume !== after.volume ? 1 : 0;
}

try {
  process.exitCode = await main();
} finally {
  rmSync(home, { recursive: true, force: true });
}
