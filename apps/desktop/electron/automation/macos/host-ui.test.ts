import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CATALOG, runPlan } from "@desktop-agent/agent-core";
import { type ChildProcess, spawn } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import { AX_TARGET_BIN, HOST_BIN, buildHost } from "../../../native/build-host";
import { HostClient } from "./host-client";
import { createHostUi } from "./host-ui";
// These tests open a small "reze-host test target" window on screen. They run only when asked
// (`bun run test:host`), so a plain `bun test` never pops a window up on the user's screen (user, 2026-12-06).
const windows = process.env.REZE_WINDOW_TESTS === "1";

// R3 end to end on real processes: a typed plan, run by agent-core, against the harmless fixture window through
// reze-host. Needs macOS and the Accessibility permission for the app running the tests (skips otherwise).
const mac = process.platform === "darwin";
if (mac) await buildHost();
const host = new HostClient({ binary: HOST_BIN });
const trusted = mac ? (await host.start()).axTrusted : false;
const APP = path.basename(AX_TARGET_BIN); // a bare binary's app name is its file name

describe.skipIf(!mac || !trusted || !windows)("plan-then-execute through reze-host (fixture window)", () => {
  let fixture: ChildProcess;
  beforeAll(async () => {
    fixture = spawn(AX_TARGET_BIN, [], { stdio: ["pipe", "pipe", "ignore"] });
    await new Promise((r) => createInterface({ input: fixture.stdout! }).once("line", r));
    await Bun.sleep(300);
  });
  afterAll(async () => {
    fixture?.kill();
    await host.stop();
  });

  const ui = () => {
    const h = createHostUi(host);
    return { resolve: h.resolve, execute: h.execute, observe: h.observe };
  };
  const confirmations: string[] = [];
  const base = () => ({ catalog: CATALOG, executor: ui(), neverRead: ["1Password"], signal: new AbortController().signal, confirm: async (t: string) => (confirmations.push(t), true) });

  test("a two-step plan resolves each control just before acting, confirms with its real name, and verifies", async () => {
    const result = await runPlan({
      ...base(),
      plan: {
        steps: [
          { action: "click", args: { app: APP, target: { name: "bump", role: "button" } } },
          { action: "type_text", args: { app: APP, target: { name: "plain", role: "text_field" }, text: "hello from a plan" } },
        ],
      },
    });
    expect(result).toMatchObject({ stopped: "finished", replans: 0 });
    expect(confirmations).toEqual([`Click “Bump” in ${APP}`, `Type “hello from a plan” into Plain field in ${APP}`]);
    const read = await host.request<{ nodes: { value?: string }[] }>("ax.read", { app: { name: APP }, scope: "app" });
    expect(read.ok && read.result.nodes.some((n) => n.value === "count 1")).toBe(true);
    expect(read.ok && read.result.nodes.some((n) => n.value === "hello from a plan")).toBe(true);
  });

  test("a password field is refused after resolving it, before any confirmation", async () => {
    confirmations.length = 0;
    const result = await runPlan({ ...base(), plan: { steps: [{ action: "type_text", args: { app: APP, target: { name: "password" }, text: "hunter2" } }] } });
    expect(result.stopped).toBe("denied");
    expect(confirmations).toEqual([]);
  });

  test("a control that does not exist stops the plan; the re-plan gets nearby names, not a snapshot", async () => {
    let failure = "";
    const result = await runPlan({
      ...base(),
      plan: { steps: [{ action: "click", args: { app: APP, target: { name: "Send", role: "button" } } }] },
      replan: async (ctx) => ((failure = ctx.failure), null),
    });
    expect(result.stopped).toBe("failed");
    expect(failure).toContain("I can’t find “Send”");
    expect(failure).toContain("Bump");
    expect(failure.length).toBeLessThan(600);
  });
});
