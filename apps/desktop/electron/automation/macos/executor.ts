import type { Executor } from "@desktop-agent/agent-core";
import { createRequire } from "node:module";
import path from "node:path";
import type { Run } from "../run";
import { type DesktopBinary, createDesktopActions } from "./agent-desktop";
import { createScriptActions } from "./scripts";

/**
 * agent-desktop's native binary for this Mac, from the pinned npm package (never its Node launcher or install script).
 * shortcut: resolves inside node_modules; a packaged app must unpack and re-sign these binaries (Task 10 notes).
 */
export function agentDesktopBinary(home: string, arch = process.arch): DesktopBinary {
  const bin = path.join(path.dirname(createRequire(import.meta.url).resolve("agent-desktop/package.json")), "bin");
  return { binary: path.join(bin, `agent-desktop-darwin-${arch}`), helper: path.join(bin, `agent-desktop-macos-helper-darwin-${arch}`), home };
}

/** The macOS Executor: AppleScript for app-level actions, agent-desktop for reading and using an app's controls. */
export function createMacExecutor(run: Run, bin: DesktopBinary): Executor {
  const desktop = createDesktopActions(run, bin);
  const handlers = { ...createScriptActions(run), ...desktop.handlers };
  return {
    platform: "darwin",
    /** Is the app installed? `open -Ra` finds it without launching it or showing a "Where is it?" dialog. */
    async check({ app }, signal) {
      const found = await run("open", ["-Ra", app], signal);
      return found.ok ? { ok: true } : { ok: false, code: "APP_NOT_FOUND", message: `${app} isn’t installed.`, retry: "safe" };
    },
    /** Which app is in front (for plan expectations). The slow osascript route; reze-host's is ~0.1 ms (R4 routes it). */
    async observe(signal) {
      const r = await run("osascript", ["-e", 'tell application "System Events" to get name of first application process whose frontmost is true'], signal);
      return r.ok ? { frontmostApp: r.stdout } : {};
    },
    resolve: desktop.resolve,
    async execute(name, args, signal, target) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "NOT_SUPPORTED", message: `${name} isn’t available on this Mac yet.`, retry: "unsafe" };
      return handler(args, signal, target);
    },
  };
}
