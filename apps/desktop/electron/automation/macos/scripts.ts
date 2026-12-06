import type { ExecResult } from "@desktop-agent/agent-core";
import os from "node:os";
import type { Run, RunResult } from "../run";

/**
 * The AppleScript side of the macOS executor: app-level actions through each app's scripting dictionary.
 * Every script is a fixed template with an `on run argv` handler; the model's words arrive only as argv, so
 * they are data, never code (checked against injection in the T1 spike and in the tests).
 */
// Method syntax keeps each handler's own argument type (the loop has already checked args against the action's schema).
type Handler = { handle(args: unknown, signal: AbortSignal): Promise<ExecResult> }["handle"];

const script = (...lines: string[]) => ["on run argv", ...lines, "end run"].join("\n");

const OPEN_APP = script(
  "set appName to item 1 of argv",
  "tell application appName to activate", // launches it; macOS may keep another app in front (cooperative activation)
  "set bid to id of application appName",
  'tell application "System Events"',
  "  repeat 50 times",
  "    if exists (first application process whose bundle identifier is bid) then exit repeat",
  "    delay 0.1",
  "  end repeat",
  "  set frontmost of (first application process whose bundle identifier is bid) to true", // what works from the background (T1)
  "  delay 0.2",
  '  if bundle identifier of (first application process whose frontmost is true) is bid then return "front"',
  "end tell",
  'return "behind"',
);
const QUIT_APP = script(
  "set appName to item 1 of argv",
  'if application appName is not running then return "not running"',
  "tell application appName to quit",
  "repeat 50 times",
  '  if application appName is not running then return "quit"',
  "  delay 0.1",
  "end repeat",
  'return "still running"',
);
const SET_VOLUME = script("set volume output volume ((item 1 of argv) as integer)", "return output volume of (get volume settings)");
const NEW_NOTE = script('tell application "Notes" to make new note with properties {name:(item 1 of argv), body:(item 2 of argv)}', 'return "ok"');
const NEW_REMINDER = script(
  'tell application "Reminders" to tell default list to make new reminder with properties {name:(item 1 of argv), body:(item 2 of argv)}',
  'return "ok"',
);
// One fixed script per player: a dictionary command needs the app's name written in the script, and the schema
// only allows these two, so the model never chooses what is written here.
const PLAYERS = {
  Music: {
    playpause: script('tell application "Music" to playpause', 'tell application "Music" to return player state as text'),
    play: script('tell application "Music" to play', 'tell application "Music" to return player state as text'),
    pause: script('tell application "Music" to pause', 'tell application "Music" to return player state as text'),
    next: script('tell application "Music" to next track', 'return "ok"'),
  },
  Spotify: {
    playpause: script('tell application "Spotify" to playpause', 'tell application "Spotify" to return player state as text'),
    play: script('tell application "Spotify" to play', 'tell application "Spotify" to return player state as text'),
    pause: script('tell application "Spotify" to pause', 'tell application "Spotify" to return player state as text'),
    next: script('tell application "Spotify" to next track', 'return "ok"'),
  },
} as const;

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A refused Automation permission, or any other osascript failure, in plain words. */
export function osascriptError(stderr: string, app: string): ExecResult {
  if (/-1743\b/.test(stderr)) {
    return { ok: false, code: "AUTOMATION_DENIED", message: `I’m not allowed to control ${app}. Allow it in System Settings, Privacy & Security, Automation.`, retry: "unsafe" };
  }
  return { ok: false, code: "SCRIPT_FAILED", message: `${app} didn’t do it.`, retry: "unsafe" };
}

function failure(result: Exclude<RunResult, { ok: true }>, what: string): ExecResult {
  if (result.kind === "timeout") return { ok: false, code: "TIMEOUT", message: `${what} took too long.`, retry: "unsafe" };
  if (result.kind === "aborted") return { ok: false, code: "CANCELLED", message: "Stopped.", retry: "unsafe" };
  return osascriptError(result.stderr, what);
}

export function createScriptActions(run: Run, options: { home?: string } = {}): Record<string, Handler> {
  const home = options.home ?? os.homedir();
  // "--" ends osascript's options: without it an argument starting with "-e" is read as another line of script
  // (found by the real-process test in run.test.ts).
  const osa = (source: string, argv: string[], signal: AbortSignal) => run("osascript", ["-e", source, "--", ...argv], signal);
  /** `open -Ra` finds an app without launching it or showing a "Where is it?" dialog. */
  const exists = async (app: string, signal: AbortSignal) => (await run("open", ["-Ra", app], signal)).ok;
  const notFound = (app: string): ExecResult => ({ ok: false, code: "APP_NOT_FOUND", message: `I can’t find an app called ${app}.`, retry: "unsafe" });

  return {
    async open_app({ app }: { app: string }, signal) {
      if (!(await exists(app, signal))) return notFound(app);
      const result = await osa(OPEN_APP, [app], signal);
      if (!result.ok) return failure(result, app);
      return result.stdout === "front"
        ? { ok: true, detail: `${app} is open and in front.` }
        : { ok: false, code: "NOT_VERIFIED", message: `${app} opened but stayed behind another window.`, retry: "unsafe" };
    },
    async quit_app({ app }: { app: string }, signal) {
      if (!(await exists(app, signal))) return notFound(app);
      const result = await osa(QUIT_APP, [app], signal);
      if (!result.ok) return failure(result, app);
      if (result.stdout === "still running") return { ok: false, code: "NOT_VERIFIED", message: `${app} is still open; it may be asking to save.`, retry: "unsafe" };
      return { ok: true, detail: result.stdout === "not running" ? `${app} wasn’t open.` : `${app} has quit.` };
    },
    async play_pause({ app }: { app: keyof typeof PLAYERS }, signal) {
      const result = await osa(PLAYERS[app].playpause, [], signal);
      return result.ok ? { ok: true, detail: `${app} is ${result.stdout || "toggled"}.` } : failure(result, app);
    },
    async play({ app }: { app: keyof typeof PLAYERS }, signal) {
      const result = await osa(PLAYERS[app].play, [], signal);
      if (!result.ok) return failure(result, app);
      return { ok: true, detail: `${app} is ${result.stdout || "playing"}.`, verified: result.stdout === "playing" };
    },
    async pause({ app }: { app: keyof typeof PLAYERS }, signal) {
      const result = await osa(PLAYERS[app].pause, [], signal);
      if (!result.ok) return failure(result, app);
      return { ok: true, detail: `${app} is ${result.stdout || "paused"}.`, verified: result.stdout === "paused" };
    },
    async next_track({ app }: { app: keyof typeof PLAYERS }, signal) {
      const result = await osa(PLAYERS[app].next, [], signal);
      return result.ok ? { ok: true, detail: `${app} skipped to the next track.` } : failure(result, app);
    },
    async set_volume({ level }: { level: number }, signal) {
      const result = await osa(SET_VOLUME, [String(level)], signal);
      if (!result.ok) return failure(result, "The volume change");
      return Number(result.stdout) === level
        ? { ok: true, detail: `The volume is ${level}%.` }
        : { ok: false, code: "NOT_VERIFIED", message: `The volume reads ${result.stdout}%, not ${level}%.`, retry: "unsafe" };
    },
    async wait({ seconds }: { seconds: number }, signal) {
      await new Promise<void>((done) => {
        const timer = setTimeout(done, seconds * 1000);
        signal.addEventListener("abort", () => (clearTimeout(timer), done()), { once: true });
      });
      return signal.aborted ? { ok: false, code: "CANCELLED", message: "Stopped.", retry: "safe" } : { ok: true, detail: "Waited." };
    },
    async open_url({ url, app }: { url: string; app?: string }, signal) {
      // The schema allows only http and https links; a named browser opens it there (execFile: no shell).
      const result = await run("open", app ? ["-a", app, url] : [url], signal);
      return result.ok ? { ok: true, detail: `Opened ${url}.` } : failure(result, "Opening the link");
    },
    async new_note({ title, body }: { title: string; body: string }, signal) {
      const result = await osa(NEW_NOTE, [title, escapeHtml(body)], signal); // Notes reads the body as HTML
      return result.ok ? { ok: true, detail: `Created the note “${title}”.` } : failure(result, "Notes");
    },
    async new_reminder({ title, notes }: { title: string; notes: string }, signal) {
      const result = await osa(NEW_REMINDER, [title, notes], signal);
      return result.ok ? { ok: true, detail: `Added the reminder “${title}”.` } : failure(result, "Reminders");
    },
    async find_in_finder({ query }: { query: string }, signal) {
      const result = await run("mdfind", ["-onlyin", home, "-name", query], signal);
      if (!result.ok) return failure(result, "The file search");
      const paths = result.stdout.split("\n").filter(Boolean);
      if (!paths.length) return { ok: true, detail: `No files in your home folder are named like “${query}”.` };
      return { ok: true, detail: [`${paths.length} file(s) named like “${query}”${paths.length > 10 ? ", the first 10" : ""}:`, ...paths.slice(0, 10)].join("\n") };
    },
  };
}
