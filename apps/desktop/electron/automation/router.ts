import { type ExecFailure, type ExecResult, type Executor, type Resolved, appKey } from "@desktop-agent/agent-core";
import { type DesktopBinary, createDesktopActions } from "./macos/agent-desktop";
import type { HostClient } from "./macos/host-client";
import { createHostUi } from "./macos/host-ui";
import { type AxNode, renderAppText } from "./macos/read-app";
import { createScriptActions } from "./macos/scripts";
import type { Run } from "./run";
import { readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const APP_DIRS = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", path.join(os.homedir(), "Applications")];
/** The installed apps' names, from the standard folders (no app is opened or asked anything). */
export function standardApps(): string[] {
  return APP_DIRS.flatMap((dir) => {
    try {
      return readdirSync(dir).filter((f) => f.endsWith(".app")).map((f) => f.slice(0, -4));
    } catch {
      return [];
    }
  });
}

/**
 * The one app a spoken name means, by whole words: "Brave" → "Brave Browser", "Teams" → "Microsoft Teams", "Chrome"
 * → "Google Chrome". An exact name wins; otherwise exactly one app must contain the name as whole words. Several
 * matches (or none) give null: never a guess.
 */
export function matchApp(spoken: string, names: readonly string[]): string | null {
  const want = appKey(spoken);
  if (!want) return null;
  const exact = names.find((n) => appKey(n) === want);
  if (exact) return exact;
  const hits = new Map<string, string>();
  for (const n of names) {
    const k = appKey(n);
    if (k.startsWith(`${want} `) || k.endsWith(` ${want}`) || k.includes(` ${want} `)) hits.set(k, n);
  }
  return hits.size === 1 ? [...hits.values()][0]! : null;
}

export type RouterDeps = {
  /** null on non-macOS or when the host is disabled. */
  host: Pick<HostClient, "request" | "start"> | null;
  /** Process runner for AppleScript, `open`, `mdfind` and agent-desktop. */
  run: Run;
  /** agent-desktop binary; null = no accessibility fallback. */
  desktop: DesktopBinary | null;
  /** Names of the installed apps (default: the standard Applications folders), for "Brave" → "Brave Browser". */
  installedApps?: () => string[];
};

type HostCall = { method: string; params: unknown; done(result: Record<string, unknown>): ExecResult };
const ok = (detail: string, verified?: boolean): ExecResult => ({ ok: true, detail, ...(verified === undefined ? {} : { verified }) });
const unverified = (message: string): ExecResult => ({ ok: false, code: "NOT_VERIFIED", message, retry: "unsafe" });
const script = (template: string, args: string[] = []) => ({ method: "script.run", params: { template, args } });
const value = (r: Record<string, unknown>) => String(r.value ?? "");

const MAX_SCENE = 60_000;
const isClipboardScene = (text: string) => {
  try {
    return (JSON.parse(text) as { type?: unknown })?.type === "excalidraw/clipboard";
  } catch {
    return false;
  }
};
/** App-level actions reze-host can do itself (NSWorkspace, or its compiled templates). The rest run as before. */
// Method syntax keeps each entry's own argument type (agent-core has already checked args against the schema).
const HOST_ACTIONS: Record<string, { make(args: unknown): HostCall }["make"]> = {
  // What is in the app's front window: its text (messages, page text) and controls (user, 2026-12-06).
  read_app: ({ app }: { app: string }) => ({
    method: "ax.read",
    params: { app: { name: app }, scope: "window", interactiveOnly: false, maxNodes: 1500, maxDepth: 60 },
    done: (r) => ok(renderAppText(app, (r.nodes as AxNode[] | undefined) ?? [])),
  }),
  // Excalidraw is a canvas AX can't see: its scene goes in and out through the clipboard (the host restores the person's).
  paste_drawing: ({ app, scene, replace }: { app: string; scene: string; replace?: boolean }) => ({
    method: "drawing.paste",
    params: { app: { name: app }, scene, replace: replace === true },
    done: () => ok(`Pasted the drawing into ${app}.`),
  }),
  copy_drawing: ({ app }: { app: string }) => ({
    method: "drawing.copy",
    params: { app: { name: app } },
    done: (r) => {
      const scene = String(r.scene ?? "");
      if (!isClipboardScene(scene)) return unverified(`I couldn’t copy a drawing out of ${app}; is Excalidraw open there?`);
      return ok(scene.length > MAX_SCENE ? `${scene.slice(0, MAX_SCENE)}… (cut off: the drawing is too big to read whole)` : scene);
    },
  }),
  open_app: ({ app }: { app: string }) => ({
    method: "apps.launch",
    params: { app: { name: app }, activate: true },
    done: (r) => (r.frontmost === true ? ok(`${app} is open and in front.`) : unverified(`${app} opened but stayed behind another window.`)),
  }),
  quit_app: ({ app }: { app: string }) => ({
    method: "apps.quit",
    params: { app: { name: app } },
    done: (r) => (r.stillRunning === true ? unverified(`${app} is still open; it may be asking to save.`) : ok(r.wasRunning === false ? `${app} wasn’t open.` : `${app} has quit.`)),
  }),
  play_pause: ({ app }: { app: string }) => ({ ...script(`${app.toLowerCase()}.playpause`), done: (r) => ok(`${app} is ${value(r) || "toggled"}.`) }),
  play: ({ app }: { app: string }) => ({ ...script(`${app.toLowerCase()}.play`), done: (r) => ok(`${app} is ${value(r) || "playing"}.`, value(r) === "playing") }),
  pause: ({ app }: { app: string }) => ({ ...script(`${app.toLowerCase()}.pause`), done: (r) => ok(`${app} is ${value(r) || "paused"}.`, value(r) === "paused") }),
  next_track: ({ app }: { app: string }) => ({ ...script(`${app.toLowerCase()}.next`), done: () => ok(`${app} skipped to the next track.`) }),
  set_volume: ({ level }: { level: number }) => ({
    ...script("volume.set", [String(level)]),
    done: (r) => (Number(value(r)) === level ? ok(`The volume is ${level}%.`) : unverified(`The volume reads ${value(r)}%, not ${level}%.`)),
  }),
  // The host escapes the note body as HTML itself.
  new_note: ({ title, body }: { title: string; body: string }) => ({ ...script("notes.new", [title, body]), done: () => ok(`Created the note “${title}”.`) }),
  new_reminder: ({ title, notes }: { title: string; notes: string }) => ({ ...script("reminders.new", [title, notes]), done: () => ok(`Added the reminder “${title}”.`) }),
};

/**
 * May another channel try? Only when the host guarantees nothing happened: it is down, or it refused before acting
 * (NOT_SUPPORTED, UNKNOWN_METHOD or any "safe" code). Never after INTERRUPTED (Cooperative Control must see it),
 * a cancel, a timeout, a crash mid-request or any "unsafe" answer: the action may have landed, and a second channel
 * would do it twice.
 */
export const mayFallBack = (f: ExecFailure) => f.code === "HOST_UNAVAILABLE" || (f.retry === "safe" && f.code !== "INTERRUPTED" && f.code !== "CANCELLED");
/** A selector's answer, not a channel failure: asking agent-desktop the same question could pick a different element. */
const SELECTION_ANSWERS = new Set(["NOT_FOUND", "AMBIGUOUS", "NOT_ACTIONABLE"]);

/** A resolved handle carries its channel, so a step is always executed where it was resolved. */
const HOST = "host:";
const DESKTOP = "ad:";
const tag = (prefix: string, target: Resolved): Resolved => ({ ...target, handle: prefix + target.handle });
const untag = (prefix: string, target: Resolved): Resolved | null => (target.handle.startsWith(prefix) ? { ...target, handle: target.handle.slice(prefix.length) } : null);
const notResolved: ExecResult = { ok: false, code: "NOT_RESOLVED", message: "The control wasn’t looked up first.", retry: "safe" };

/**
 * The macOS Executor (Task 10, R4): every catalog action goes to the best channel.
 * - App-level: reze-host (NSWorkspace, compiled templates), else the osascript handlers; open_url and
 *   find_in_finder always run `open` / `mdfind`.
 * - Controls (click, type_text): resolved by reze-host, else agent-desktop; executed on the channel that resolved them.
 * - read_app: host ax.read (the window's text and controls), else agent-desktop.
 * - check / observe: reze-host (~0.1 ms), else `open -Ra` / osascript.
 */
export function createRouter({ host, run, desktop, installedApps }: RouterDeps): Executor {
  // createHostUi only calls `request`.
  const hostUi = host ? createHostUi(host as HostClient) : null;
  const ad = desktop ? createDesktopActions(run, desktop) : null;
  const handlers = { ...createScriptActions(run), ...ad?.handlers };

  return {
    platform: "darwin",
    async check({ app }, signal) {
      if (host) {
        const r = await host.request<{ apps: { name: string }[] }>("apps.running", undefined, { signal });
        // appKey: macOS names some apps with invisible marks ("\u200EWhatsApp", first real run).
        if (r.ok && r.result.apps?.some((a) => appKey(a.name) === appKey(app))) return { ok: true };
      }
      // Not running (or no host): `open -Ra` finds it without launching it or showing a "Where is it?" dialog.
      const found = await run("open", ["-Ra", app], signal);
      // Asks instead of giving up (user, 2026-12-06: "if it doesn't know what I do it should ask me and then remember"):
      // the answer comes back as the next request, and the prompt has Reze offer to remember it.
      return found.ok
        ? { ok: true }
        : { ok: false, code: "APP_NOT_FOUND", message: `I can’t find an app called “${app}” on this Mac. What do you use for it, a website or another app?`, retry: "safe" };
    },
    async observe(signal) {
      const seen = await hostUi?.observe(signal);
      if (seen?.frontmostApp) return seen;
      const r = await run("osascript", ["-e", 'tell application "System Events" to get name of first application process whose frontmost is true'], signal);
      return r.ok ? { frontmostApp: r.stdout } : {};
    },
    async resolve(name, args, signal) {
      if (hostUi) {
        const r = await hostUi.resolve(name, args, signal);
        if (r.ok) return { ok: true, target: tag(HOST, r.target) };
        if (!ad || !mayFallBack(r) || SELECTION_ANSWERS.has(r.code)) return r;
      }
      if (!ad) return { ok: false, code: "NOT_SUPPORTED", message: "This computer can’t find controls by name yet.", retry: "safe" };
      const r = await ad.resolve(name, args, signal);
      return r.ok ? { ok: true, target: tag(DESKTOP, r.target) } : r;
    },
    async execute(name, args, signal, target) {
      if (target) {
        const onHost = untag(HOST, target);
        if (onHost) return hostUi ? hostUi.execute(name, args, signal, onHost) : notResolved;
        const onDesktop = untag(DESKTOP, target);
        // agent-desktop can type but not send: a "type and send" must never report done without the send.
        if (onDesktop && name === "type_text" && (args as { submit?: unknown }).submit === true) {
          return { ok: false, code: "NOT_SUPPORTED", message: "I can’t send from that app yet.", retry: "safe" };
        }
        const handler = handlers[name];
        return onDesktop && ad && handler ? handler(args, signal, onDesktop) : notResolved;
      }
      const call = host ? HOST_ACTIONS[name]?.(args) : undefined;
      let hostFailure: ExecFailure | undefined;
      if (host && call) {
        const r = await host.request(call.method, call.params, { signal });
        if (r.ok) return call.done(r.result);
        hostFailure = { ok: false, ...r.error };
        if (!mayFallBack(hostFailure)) return hostFailure;
      }
      const handler = handlers[name];
      if (handler) return handler(args, signal);
      return hostFailure ?? { ok: false, code: "NOT_SUPPORTED", message: `${name} isn’t available on this Mac yet.`, retry: "unsafe" };
    },
    /** Running apps first (what the person is using), then installed ones. */
    async appName(spoken, signal) {
      const running = host ? await host.request<{ apps: { name: string }[] }>("apps.running", undefined, { signal }) : null;
      const runningNames = running?.ok ? (running.result.apps ?? []).map((a) => a.name) : [];
      // An exact name anywhere wins over a partial match (final review: "Music" must not become a running "YouTube
      // Music"); only then partial matches, running apps first.
      const installed = (installedApps ?? standardApps)();
      const exact = [...runningNames, ...installed].find((n) => appKey(n) === appKey(spoken));
      const real = exact ?? matchApp(spoken, runningNames) ?? matchApp(spoken, installed);
      // WhatsApp's real name starts with U+200E, which AppName refuses; the host matches by appKey, so the clean name works.
      return real?.replace(/[\p{Cf}\p{Cc}]/gu, "").trim() || null;
    },
    async checkEffect(name, args, signal, target) {
      const onHost = target && untag(HOST, target);
      return onHost && hostUi ? hostUi.checkEffect(name, args, signal, onHost) : "unknown";
    },
  };
}
