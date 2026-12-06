import { describe, expect, test } from "bun:test";
import { CATALOG, runPlan, runStep } from "@desktop-agent/agent-core";
import type { HostResult } from "./macos/host-client";
import { type RouterDeps, createRouter, matchApp } from "./router";
import type { Run, RunResult } from "./run";

const signal = new AbortController().signal;
const BIN = { binary: "agent-desktop", helper: "helper", home: "/tmp" };
const fail = (code: string, retry: "safe" | "unsafe" = "unsafe"): HostResult<never> => ({ ok: false, error: { code, message: `${code} message`, retry } });

/** A fake reze-host: `answer(method, params)` decides each reply; every request is recorded. */
function fakeHost(answer: (method: string, params: unknown) => HostResult<unknown>) {
  const calls: { method: string; params: unknown }[] = [];
  return {
    calls,
    host: {
      start: async () => ({ pid: 1, version: "test", axTrusted: true }),
      request: async (method: string, params?: unknown) => (calls.push({ method, params }), answer(method, params)),
    } as unknown as NonNullable<RouterDeps["host"]>,
  };
}
/** A fake process runner: `answer(file, args)` decides each result; every run is recorded. */
function fakeRun(answer: (file: string, args: string[]) => RunResult = () => ({ ok: true, stdout: "" })) {
  const calls: string[][] = [];
  const run: Run = async (file, args) => (calls.push([file, ...args]), answer(file, args));
  return { calls, run };
}
const hostDown = () => fakeHost(() => fail("HOST_UNAVAILABLE"));

describe("app-level actions", () => {
  test("go to reze-host when it is up; no process is started", async () => {
    const { host, calls } = fakeHost((method) => (method === "apps.launch" ? { ok: true, result: { frontmost: true } } : { ok: true, result: { value: "30" } }));
    const proc = fakeRun();
    const router = createRouter({ host, run: proc.run, desktop: BIN });
    expect(await router.execute("open_app", { app: "Spotify" }, signal)).toEqual({ ok: true, detail: "Spotify is open and in front." });
    expect(await router.execute("set_volume", { level: 30 }, signal)).toEqual({ ok: true, detail: "The volume is 30%." });
    expect(await router.execute("play", { app: "Spotify" }, signal)).toMatchObject({ ok: true, verified: false });
    expect(calls).toEqual([
      { method: "apps.launch", params: { app: { name: "Spotify" }, activate: true } },
      { method: "script.run", params: { template: "volume.set", args: ["30"] } },
      { method: "script.run", params: { template: "spotify.play", args: [] } },
    ]);
    expect(proc.calls).toEqual([]);
  });

  test("open_url and find_in_finder have no host method and run as before", async () => {
    const { host, calls } = fakeHost(() => ({ ok: true, result: {} }));
    const proc = fakeRun();
    const router = createRouter({ host, run: proc.run, desktop: null });
    expect(await router.execute("open_url", { url: "https://example.com" }, signal)).toMatchObject({ ok: true });
    expect(calls).toEqual([]);
    expect(proc.calls).toEqual([["open", "https://example.com"]]);
  });

  test("host down (not started, crash-paused, binary missing) → the osascript handler", async () => {
    const { host } = hostDown();
    const proc = fakeRun(() => ({ ok: true, stdout: "30" }));
    const router = createRouter({ host, run: proc.run, desktop: null });
    expect(await router.execute("set_volume", { level: 30 }, signal)).toEqual({ ok: true, detail: "The volume is 30%." });
    expect(proc.calls).toHaveLength(1);
    expect(proc.calls[0]![0]).toBe("osascript");
  });

  for (const code of ["NOT_SUPPORTED", "UNKNOWN_METHOD", "APP_NOT_FOUND", "INVALID_PARAMS"]) {
    test(`host refused before acting (${code}, safe) → the osascript handler`, async () => {
      const { host } = fakeHost(() => fail(code, "safe"));
      const proc = fakeRun();
      const router = createRouter({ host, run: proc.run, desktop: null });
      await router.execute("next_track", { app: "Music" }, signal);
      expect(proc.calls.map((c) => c[0])).toEqual(["osascript"]);
    });
  }

  test("INTERRUPTED reaches agent-core unchanged, never falls back, and pauses the step", async () => {
    const { host } = fakeHost(() => fail("INTERRUPTED", "safe"));
    const proc = fakeRun();
    const router = createRouter({ host, run: proc.run, desktop: BIN });
    expect(await router.execute("set_volume", { level: 30 }, signal)).toEqual({ ok: false, code: "INTERRUPTED", message: "INTERRUPTED message", retry: "safe" });
    const step = await runStep({ catalog: CATALOG, executor: router, confirm: async () => true, neverRead: [], signal }, "set_volume", { level: 30 });
    expect(step).toMatchObject({ kind: "paused", delivery: "none" });
    expect(proc.calls).toEqual([]);
  });

  for (const [code, retry] of [["TIMEOUT", "unsafe"], ["HOST_UNRESPONSIVE", "unsafe"], ["HOST_CRASHED", "unsafe"], ["SCRIPT_FAILED", "unsafe"], ["CANCELLED", "safe"], ["CANCELLED", "unsafe"]] as const) {
    test(`${code} (${retry}) may have acted: no fallback, passed through`, async () => {
      const { host } = fakeHost(() => fail(code, retry));
      const proc = fakeRun();
      const router = createRouter({ host, run: proc.run, desktop: BIN });
      expect(await router.execute("new_note", { title: "Groceries", body: "" }, signal)).toEqual({ ok: false, code, message: `${code} message`, retry });
      expect(proc.calls).toEqual([]);
    });
  }

  test("without a host every action runs on the old handlers; unknown actions are refused", async () => {
    const proc = fakeRun();
    const router = createRouter({ host: null, run: proc.run, desktop: null });
    await router.execute("open_url", { url: "https://example.com" }, signal);
    expect(proc.calls).toEqual([["open", "https://example.com"]]);
    expect(await router.execute("run_shell", {}, signal)).toMatchObject({ ok: false, code: "NOT_SUPPORTED" });
  });
});

describe("controls: resolved and executed on the same channel", () => {
  const found = (name: string) => ({ ok: true as const, result: { matches: [{ id: "e1", role: "AXButton", name, enabled: true }], app: { name: "TextEdit" } } });
  const adFound = (name: string): RunResult => ({ ok: true, stdout: JSON.stringify({ ok: true, data: { matches: [{ ref_id: "@r1", role: "button", name }] } }) });
  const args = { app: "TextEdit", target: { name: "Save", role: "any", match: "contains" } };

  test("resolved on the host → pressed on the host with the host's own handle", async () => {
    const { host, calls } = fakeHost((method) => (method === "ax.find" ? found("Save") : { ok: true, result: {} }));
    const proc = fakeRun();
    const router = createRouter({ host, run: proc.run, desktop: BIN });
    const r = await router.resolve!("click", args, signal);
    expect(r).toMatchObject({ ok: true, target: { name: "Save", app: "TextEdit" } });
    expect(await router.execute("click", args, signal, r.ok ? r.target : undefined)).toMatchObject({ ok: true });
    expect(calls.at(-1)).toEqual({ method: "ax.press", params: { element: "e1" } });
    expect(proc.calls).toEqual([]);
  });

  test("host down at resolve → agent-desktop resolves and executes; the host is never asked to act", async () => {
    const { host, calls } = hostDown();
    const proc = fakeRun((_file, a) => (a[0] === "find" ? adFound("Save") : { ok: true, stdout: JSON.stringify({ ok: true, data: {} }) }));
    const router = createRouter({ host, run: proc.run, desktop: BIN });
    const r = await router.resolve!("click", args, signal);
    expect(r.ok).toBe(true);
    expect(await router.execute("click", args, signal, r.ok ? r.target : undefined)).toMatchObject({ ok: true });
    expect(proc.calls.at(-1)).toEqual(["agent-desktop", "click", "@r1"]);
    expect(calls.map((c) => c.method)).toEqual(["ax.find"]);
  });

  test("a host-resolved target is never executed elsewhere, even if the host has gone down since", async () => {
    let up = true;
    const { host } = fakeHost((method) => (!up ? fail("HOST_UNAVAILABLE") : method === "ax.find" ? found("Save") : { ok: true, result: {} }));
    const proc = fakeRun();
    const router = createRouter({ host, run: proc.run, desktop: BIN });
    const r = await router.resolve!("click", args, signal);
    up = false;
    expect(await router.execute("click", args, signal, r.ok ? r.target : undefined)).toMatchObject({ ok: false, code: "HOST_UNAVAILABLE" });
    expect(proc.calls).toEqual([]);
  });

  test("a host's answer (not found, ambiguous) or an unsafe failure is final: no second search", async () => {
    for (const answer of [{ ok: true as const, result: { matches: [], app: { name: "TextEdit" } } }, fail("HOST_CRASHED")]) {
      const { host } = fakeHost((method) => (method === "ax.read" ? { ok: true, result: { nodes: [] } } : answer));
      const proc = fakeRun();
      const r = await createRouter({ host, run: proc.run, desktop: BIN }).resolve!("click", args, signal);
      expect(r.ok).toBe(false);
      expect(proc.calls).toEqual([]);
    }
  });

  test("an untagged or forged handle is refused without acting", async () => {
    const { host, calls } = fakeHost(() => ({ ok: true, result: {} }));
    const router = createRouter({ host, run: fakeRun().run, desktop: BIN });
    expect(await router.execute("click", args, signal, { handle: "e1", app: "TextEdit", role: "AXButton", name: "Save" })).toMatchObject({ ok: false, code: "NOT_RESOLVED" });
    expect(calls).toEqual([]);
  });

  test("checkEffect asks the channel that acted (host), and is unknown for agent-desktop", async () => {
    const { host } = fakeHost(() => ({ ok: true, result: { matches: [{ id: "f", role: "AXTextField", name: "To", value: "hi" }] } }));
    const router = createRouter({ host, run: fakeRun().run, desktop: BIN });
    const typed = { app: "Mail", target: { name: "To", role: "any", match: "contains" }, text: "hi" };
    expect(await router.checkEffect!("type_text", typed, signal, { handle: "host:f", app: "Mail", role: "AXTextField", name: "To" })).toBe("present");
    expect(await router.checkEffect!("type_text", typed, signal, { handle: "ad:@f", app: "Mail", role: "textfield", name: "To" })).toBe("unknown");
  });

  // Spoof (R4 acceptance): the model asks to click "Save"; the control really found is "Delete all saved".
  for (const channel of ["host", "agent-desktop"] as const) {
    test(`spoof via ${channel}: the confirmation names the resolved element, not the model's words`, async () => {
      const { host } = channel === "host" ? fakeHost((method) => (method === "ax.find" ? found("Delete all saved") : { ok: true, result: {} })) : hostDown();
      const proc = fakeRun((_file, a) => (a[0] === "find" ? adFound("Delete all saved") : { ok: true, stdout: JSON.stringify({ ok: true, data: {} }) }));
      const asked: string[] = [];
      const result = await runPlan({
        catalog: CATALOG,
        executor: createRouter({ host, run: proc.run, desktop: BIN }),
        neverRead: [],
        signal,
        confirm: async (text) => (asked.push(text), false),
        plan: { steps: [{ action: "click", args: { app: "TextEdit", target: { name: "Save" } } }] },
      });
      expect(asked).toEqual(["Click “Delete all saved” in TextEdit"]);
      expect(result.stopped).toBe("declined");
    });
  }
});

describe("which app a spoken name means (live: “Brave isn’t installed”)", () => {
  const apps = ["Brave Browser", "Microsoft Teams", "Google Chrome", "Notes", "Notesnook", "Microsoft Word", "Microsoft Excel"];
  test("whole-word matches, exact names first; several or none give null", () => {
    expect(matchApp("Brave", apps)).toBe("Brave Browser");
    expect(matchApp("teams", apps)).toBe("Microsoft Teams");
    expect(matchApp("Chrome", apps)).toBe("Google Chrome");
    expect(matchApp("Notes", apps)).toBe("Notes");
    expect(matchApp("Microsoft", apps)).toBeNull(); // Teams, Word or Excel: never a guess
    expect(matchApp("Bra", apps)).toBeNull(); // not a whole word
    expect(matchApp("", apps)).toBeNull();
  });
  test("an exact name wins over a running app that merely contains it (Music, not YouTube Music)", async () => {
    const { host } = fakeHost(() => ({ ok: true, result: { apps: [{ name: "YouTube Music" }, { name: "Fantastical - Calendar & Tasks" }] } }));
    const router = createRouter({ host, run: fakeRun(() => ({ ok: true, stdout: "" })).run, desktop: null, installedApps: () => ["Music", "Calendar"] });
    expect(await router.appName!("Music", signal)).toBe("Music");
    expect(await router.appName!("calendar", signal)).toBe("Calendar");
  });

  test("a running app wins over an installed one; installed apps are the fallback", async () => {
    const { host } = fakeHost(() => ({ ok: true, result: { apps: [{ name: "Brave Browser Beta" }] } }));
    const router = createRouter({ host, run: fakeRun(() => ({ ok: true, stdout: "" })).run, desktop: null, installedApps: () => ["Brave Browser", "Microsoft Teams"] });
    expect(await router.appName!("Brave", signal)).toBe("Brave Browser Beta"); // the one running wins over the installed one
    expect(await router.appName!("Teams", signal)).toBe("Microsoft Teams");
  });

  // Live, 2026-12-06: WhatsApp's real name starts with U+200E, which the app-name check rightly refuses, so every
  // exploration of WhatsApp failed with "Bad arguments (app: no invisible characters)".
  test("the real name comes back without invisible marks (WhatsApp’s U+200E)", async () => {
    const { host } = fakeHost(() => ({ ok: true, result: { apps: [{ name: "‎WhatsApp" }] } }));
    const router = createRouter({ host, run: fakeRun(() => ({ ok: true, stdout: "" })).run, desktop: null, installedApps: () => [] });
    expect(await router.appName!("WhatsApp", signal)).toBe("WhatsApp");
  });
});

describe("reading an app", () => {
  test("read_app reads the window's text and controls through reze-host", async () => {
    const { host, calls } = fakeHost(() => ({ ok: true, result: { nodes: [{ id: "g1.0", depth: 0, role: "AXWindow", name: "WhatsApp" }, { id: "g1.1", depth: 1, role: "AXStaticText", value: "Mom: Dinner at 8?" }] } }));
    const r = await createRouter({ host, run: fakeRun(() => ({ ok: true, stdout: "" })).run, desktop: null }).execute("read_app", { app: "WhatsApp" }, signal);
    expect(r).toMatchObject({ ok: true });
    expect((r as { detail: string }).detail).toContain("text: Mom: Dinner at 8?");
    expect(calls[0]).toMatchObject({ method: "ax.read" });
  });
});

describe("type and send", () => {
  test("on the agent-desktop channel a send is refused before anything is typed (it can't press Return)", async () => {
    const proc = fakeRun(() => ({ ok: true, stdout: "" }));
    const router = createRouter({ host: hostDown().host, run: proc.run, desktop: { binary: "ad", helper: "h", home: "/tmp" } });
    const r = await router.execute("type_text", { app: "Claude", target: { name: "Reply" }, text: "hi", submit: true }, signal, { handle: "ad:@e1", app: "Claude", role: "textfield", name: "Reply" });
    expect(r).toMatchObject({ ok: false, code: "NOT_SUPPORTED", retry: "safe" });
    expect(proc.calls).toEqual([]);
  });
});

describe("check and observe prefer reze-host", () => {
  test("observe: the host's frontmost app; osascript only when the host can't say", async () => {
    const proc = fakeRun(() => ({ ok: true, stdout: "Finder" }));
    expect(await createRouter({ host: fakeHost(() => ({ ok: true, result: { name: "Notes" } })).host, run: proc.run, desktop: null }).observe!(signal)).toEqual({ frontmostApp: "Notes" });
    expect(proc.calls).toEqual([]);
    expect(await createRouter({ host: hostDown().host, run: proc.run, desktop: null }).observe!(signal)).toEqual({ frontmostApp: "Finder" });
    expect(proc.calls.map((c) => c[0])).toEqual(["osascript"]);
  });

  test("check: a running app passes on the host alone; otherwise `open -Ra` decides, without launching", async () => {
    const { host } = fakeHost(() => ({ ok: true, result: { apps: [{ name: "Spotify" }] } }));
    const proc = fakeRun((_file, a) => (a[1] === "Notes" ? { ok: true, stdout: "" } : { ok: false, kind: "failed", code: 1, stderr: "" }));
    const router = createRouter({ host, run: proc.run, desktop: null });
    expect(await router.check!({ app: "spotify" }, signal)).toEqual({ ok: true });
    expect(proc.calls).toEqual([]);
    expect(await router.check!({ app: "Notes" }, signal)).toEqual({ ok: true });
    expect(await router.check!({ app: "Nope" }, signal)).toMatchObject({ ok: false, code: "APP_NOT_FOUND" });
    expect(proc.calls).toEqual([["open", "-Ra", "Notes"], ["open", "-Ra", "Nope"]]);
    expect(await createRouter({ host: hostDown().host, run: proc.run, desktop: null }).check!({ app: "Notes" }, signal)).toEqual({ ok: true });
  });

  test("check: a running app with an invisible mark in its name (macOS's \u200EWhatsApp) is the same app", async () => {
    const { host } = fakeHost(() => ({ ok: true, result: { apps: [{ name: "\u200EWhatsApp" }] } }));
    const proc = fakeRun(() => ({ ok: false, kind: "failed", code: 1, stderr: "" }));
    expect(await createRouter({ host, run: proc.run, desktop: null }).check!({ app: "WhatsApp" }, signal)).toEqual({ ok: true });
    expect(proc.calls).toEqual([]);
  });
});

describe("drawings go through reze-host's clipboard methods", () => {
  const scene = JSON.stringify({ type: "excalidraw/clipboard", elements: [{ type: "rectangle" }], files: {} });
  test("paste_drawing sends the scene to drawing.paste for the named app only (the host restores the clipboard)", async () => {
    const { host, calls } = fakeHost(() => ({ ok: true, result: { pasted: true } }));
    const proc = fakeRun();
    const router = createRouter({ host, run: proc.run, desktop: BIN });
    expect(await router.execute("paste_drawing", { app: "Brave Browser", scene, replace: true }, signal)).toEqual({ ok: true, detail: "Pasted the drawing into Brave Browser." });
    expect(calls).toEqual([{ method: "drawing.paste", params: { app: { name: "Brave Browser" }, scene, replace: true } }]);
    expect(proc.calls).toEqual([]);
  });
  test("copy_drawing returns the scene as its detail, capped; an empty clipboard is not a drawing", async () => {
    let answer = scene;
    const { host } = fakeHost(() => ({ ok: true, result: { scene: answer } }));
    const router = createRouter({ host, run: fakeRun().run, desktop: null });
    expect(await router.execute("copy_drawing", { app: "Brave Browser" }, signal)).toEqual({ ok: true, detail: scene });
    answer = `{"type":"excalidraw/clipboard","elements":[${'"x",'.repeat(30_000)}"x"]}`;
    const big = await router.execute("copy_drawing", { app: "Brave Browser" }, signal);
    expect(big.ok && big.detail.length).toBeLessThan(61_000);
    answer = "just some text that mentions excalidraw";
    expect(await router.execute("copy_drawing", { app: "Brave Browser" }, signal)).toMatchObject({ ok: false, code: "NOT_VERIFIED" });
    answer = "";
    expect(await router.execute("copy_drawing", { app: "Brave Browser" }, signal)).toMatchObject({ ok: false, code: "NOT_VERIFIED" });
  });
  test("with the host down nothing else tries (no AppleScript clipboard fallback)", async () => {
    const { host } = hostDown();
    const proc = fakeRun();
    const router = createRouter({ host, run: proc.run, desktop: null });
    expect(await router.execute("paste_drawing", { app: "Brave Browser", scene }, signal)).toMatchObject({ ok: false, code: "HOST_UNAVAILABLE" });
    expect(proc.calls).toEqual([]);
  });
});
