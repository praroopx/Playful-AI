import { describe, expect, test } from "bun:test";
import { mkdtempSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCommand } from "./run";

const live = () => new AbortController().signal;

describe("runCommand (real processes)", () => {
  test("a step that runs too long is killed and reported as a timeout", async () => {
    const started = performance.now();
    expect(await runCommand("sleep", ["5"], live(), { timeoutMs: 150 })).toMatchObject({ ok: false, kind: "timeout" });
    expect(performance.now() - started).toBeLessThan(2000);
  });

  test("Escape (abort) kills the running step", async () => {
    const controller = new AbortController();
    const pending = runCommand("sleep", ["5"], controller.signal);
    setTimeout(() => controller.abort(), 50);
    expect(await pending).toMatchObject({ ok: false, kind: "aborted" });
  });

  test("API keys in the environment never reach a tool", async () => {
    process.env.FAKE_TEST_API_KEY = "gsk_never";
    const result = await runCommand("env", [], live());
    delete process.env.FAKE_TEST_API_KEY;
    expect(result.ok && result.stdout.includes("gsk_never")).toBe(false);
  });

  test.skipIf(process.platform !== "darwin")("osascript gives argv back as data: a hostile string runs nothing", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "playful-argv-"));
    const marker = path.join(dir, "pwned");
    const echo = "on run argv\nreturn item 1 of argv\nend run";
    for (const payload of [`" & (do shell script "touch ${marker}") & "`, `-e do shell script "touch ${marker}"`, "line1\nline2"]) {
      // The adapter's form: "--" ends osascript's options, so "-e …" in argv is data, not another script line.
      expect(await runCommand("osascript", ["-e", echo, "--", payload], live())).toEqual({ ok: true, stdout: payload });
    }
    expect(existsSync(marker)).toBe(false);
  });
});
