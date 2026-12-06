import { describe, expect, test } from "bun:test";
import type { RunResult } from "../run";
import { createScriptActions, osascriptError } from "./scripts";

type Call = { file: string; args: string[] };
/** A fake process runner: answers per command, records every call. */
function fakeRun(answer: (call: Call) => RunResult = () => ({ ok: true, stdout: "ok" })) {
  const calls: Call[] = [];
  return {
    calls,
    run: async (file: string, args: string[]) => {
      const call = { file, args };
      calls.push(call);
      return answer(call);
    },
  };
}
const signal = new AbortController().signal;
const HOSTILE = '" & (do shell script "touch /tmp/pwned") & "';

describe("AppleScript actions", () => {
  test("the model's words only ever travel as argv after a fixed script, never inside the script", async () => {
    const fake = fakeRun();
    const actions = createScriptActions(fake.run);
    await actions.open_app!({ app: HOSTILE }, signal);
    await actions.new_note!({ title: HOSTILE, body: HOSTILE }, signal);
    await actions.new_reminder!({ title: HOSTILE, notes: HOSTILE }, signal);
    for (const call of fake.calls.filter((c) => c.file === "osascript")) {
      const script = call.args[call.args.indexOf("-e") + 1]!;
      expect(script).not.toContain("pwned");
      expect(script).toContain("on run argv");
    }
    expect(fake.calls.some((c) => c.args.includes(HOSTILE))).toBe(true);
    for (const call of fake.calls.filter((c) => c.file === "osascript")) expect(call.args[2]).toBe("--"); // options end before any argv
  });

  test("an app that is not installed is reported plainly, and no AppleScript runs (it would pop up a Where is it? dialog)", async () => {
    const fake = fakeRun((c) => (c.file === "open" ? { ok: false, kind: "failed", code: 1, stderr: "Unable to find application named 'Nope'" } : { ok: true, stdout: "" }));
    const result = await createScriptActions(fake.run).open_app!({ app: "Nope" }, signal);
    expect(result).toEqual({ ok: false, code: "APP_NOT_FOUND", message: "I can’t find an app called Nope.", retry: "unsafe" });
    expect(fake.calls.map((c) => c.file)).toEqual(["open"]);
  });

  test("open_app checks the app exists, opens it and reports what is in front", async () => {
    const fake = fakeRun((c) => (c.file === "open" ? { ok: true, stdout: "" } : { ok: true, stdout: "front" }));
    const result = await createScriptActions(fake.run).open_app!({ app: "Spotify" }, signal);
    expect(fake.calls[0]).toEqual({ file: "open", args: ["-Ra", "Spotify"] });
    expect(result).toEqual({ ok: true, detail: "Spotify is open and in front." });
    const behind = fakeRun((c) => (c.file === "open" ? { ok: true, stdout: "" } : { ok: true, stdout: "behind" }));
    expect(await createScriptActions(behind.run).open_app!({ app: "Spotify" }, signal)).toMatchObject({ ok: false, code: "NOT_VERIFIED" });
  });

  test("wait waits, and Escape ends it at once", async () => {
    const fake = fakeRun(() => ({ ok: true, stdout: "" }));
    expect(await createScriptActions(fake.run).wait!({ seconds: 0.02 }, signal)).toEqual({ ok: true, detail: "Waited." });
    const stop = new AbortController();
    const started = performance.now();
    const waiting = createScriptActions(fake.run).wait!({ seconds: 5 }, stop.signal);
    stop.abort();
    expect(await waiting).toMatchObject({ ok: false, code: "CANCELLED" });
    expect(performance.now() - started).toBeLessThan(500);
  });

  test("set_volume sets the level and reads it back to verify", async () => {
    const fake = fakeRun(() => ({ ok: true, stdout: "40" }));
    expect(await createScriptActions(fake.run).set_volume!({ level: 40 }, signal)).toEqual({ ok: true, detail: "The volume is 40%." });
    const fakeWrong = fakeRun(() => ({ ok: true, stdout: "12" }));
    expect(await createScriptActions(fakeWrong.run).set_volume!({ level: 40 }, signal)).toMatchObject({ ok: false, code: "NOT_VERIFIED" });
  });

  test("player commands use a fixed script per player: the model cannot name another app", async () => {
    const fake = fakeRun(() => ({ ok: true, stdout: "playing" }));
    await createScriptActions(fake.run).play_pause!({ app: "Spotify" }, signal);
    expect(fake.calls[0]!.args.join(" ")).toContain('tell application "Spotify"');
  });

  test("open_url in a named browser opens it there", async () => {
    const fake = fakeRun();
    await createScriptActions(fake.run).open_url!({ url: "https://teams.microsoft.com", app: "Brave Browser" }, signal);
    expect(fake.calls.at(-1)).toMatchObject({ file: "open", args: ["-a", "Brave Browser", "https://teams.microsoft.com"] });
  });

  test("open_url hands a checked web link to the system's open command", async () => {
    const fake = fakeRun();
    await createScriptActions(fake.run).open_url!({ url: "https://example.com/a?b=c" }, signal);
    expect(fake.calls).toEqual([{ file: "open", args: ["https://example.com/a?b=c"] }]);
  });

  test("a note's body is plain text: angle brackets are escaped because Notes reads HTML", async () => {
    const fake = fakeRun();
    await createScriptActions(fake.run).new_note!({ title: "T", body: "<b>x</b> & y" }, signal);
    expect(fake.calls[0]!.args.slice(-2)).toEqual(["T", "&lt;b&gt;x&lt;/b&gt; &amp; y"]);
  });

  test("find_in_finder searches file names in the home folder only and returns at most 10 paths", async () => {
    const paths = Array.from({ length: 15 }, (_, i) => `/Users/me/f${i}.txt`).join("\n");
    const fake = fakeRun(() => ({ ok: true, stdout: paths }));
    const result = await createScriptActions(fake.run, { home: "/Users/me" }).find_in_finder!({ query: "f" }, signal);
    expect(fake.calls[0]).toEqual({ file: "mdfind", args: ["-onlyin", "/Users/me", "-name", "f"] });
    expect(result.ok && result.detail.split("\n")).toHaveLength(11); // a summary line plus 10 paths
  });

  test("a timeout and a cancel are reported as such and are not safe to retry", async () => {
    const timeout = fakeRun(() => ({ ok: false, kind: "timeout", code: null, stderr: "" }));
    expect(await createScriptActions(timeout.run).set_volume!({ level: 10 }, signal)).toMatchObject({ ok: false, code: "TIMEOUT", retry: "unsafe" });
  });
});

describe("osascript errors", () => {
  test("a refused Automation permission (-1743) says where to allow it", () => {
    expect(osascriptError("execution error: Not authorized to send Apple events to Notes. (-1743)", "Notes")).toEqual({
      ok: false,
      code: "AUTOMATION_DENIED",
      message: "I’m not allowed to control Notes. Allow it in System Settings, Privacy & Security, Automation.",
      retry: "unsafe",
    });
  });
  test("anything else becomes a short generic failure", () => {
    expect(osascriptError("weird", "Notes")).toMatchObject({ ok: false, code: "SCRIPT_FAILED", message: "Notes didn’t do it." });
  });
});
