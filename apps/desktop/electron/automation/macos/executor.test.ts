import { expect, test } from "bun:test";
import { CATALOG } from "@desktop-agent/agent-core";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCommand } from "../run";
import { agentDesktopBinary, createMacExecutor } from "./executor";

const signal = new AbortController().signal;

test("every action in the catalog has a macOS handler", async () => {
  const executor = createMacExecutor(async () => ({ ok: true, stdout: "" }), { binary: "b", helper: "h", home: "/tmp" });
  // The drawing actions go through reze-host's clipboard methods only (router.test.ts).
  for (const spec of CATALOG.filter((s) => !s.name.endsWith("_drawing"))) {
    const result = await executor.execute(spec.name, {}, signal).catch(() => null);
    expect(result === null || result.ok || result.code !== "NOT_SUPPORTED").toBe(true);
  }
  expect(await executor.execute("run_shell", {}, signal)).toMatchObject({ ok: false, code: "NOT_SUPPORTED" });
});

test.skipIf(process.platform !== "darwin")("the real agent-desktop binary answers in plain words for an app that is not open", async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "playful-ad-"));
  const executor = createMacExecutor(runCommand, agentDesktopBinary(home));
  expect(await executor.execute("read_app", { app: "NoSuchAppPlayfulTest" }, signal)).toEqual({
    ok: false,
    code: "APP_NOT_FOUND",
    message: "NoSuchAppPlayfulTest isn’t open.",
    retry: expect.stringMatching(/safe|unsafe/),
  });
});

test("prerequisite check: an installed app passes, a missing one is reported, nothing is launched", async () => {
  const calls: string[][] = [];
  const executor = createMacExecutor(async (file, args) => (calls.push([file, ...args]), args[1] === "Spotify" ? { ok: true, stdout: "" } : { ok: false, kind: "failed", code: 1, stderr: "" }), { binary: "b", helper: "h", home: "/tmp" });
  expect(executor.platform).toBe("darwin");
  expect(await executor.check!({ app: "Spotify" }, signal)).toEqual({ ok: true });
  expect(await executor.check!({ app: "Nope" }, signal)).toMatchObject({ ok: false, code: "APP_NOT_FOUND", message: "I can’t find an app called “Nope” on this Mac. What do you use for it, a website or another app?" });
  expect(calls).toEqual([["open", "-Ra", "Spotify"], ["open", "-Ra", "Nope"]]);
});
