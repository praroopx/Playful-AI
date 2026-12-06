import type { Executor } from "@desktop-agent/agent-core";
import { createRequire } from "node:module";
import path from "node:path";
import type { Run } from "../run";
import { createRouter } from "../router";
import type { DesktopBinary } from "./agent-desktop";

/**
 * agent-desktop's native binary for this Mac, from the pinned npm package (never its Node launcher or install script).
 * shortcut: resolves inside node_modules; a packaged app must unpack and re-sign these binaries (Task 10 notes).
 */
export function agentDesktopBinary(home: string, arch = process.arch): DesktopBinary {
  const bin = path.join(path.dirname(createRequire(import.meta.url).resolve("agent-desktop/package.json")), "bin");
  return { binary: path.join(bin, `agent-desktop-darwin-${arch}`), helper: path.join(bin, `agent-desktop-macos-helper-darwin-${arch}`), home };
}

/** The macOS Executor without reze-host: AppleScript for app-level actions, agent-desktop for an app's controls. */
export const createMacExecutor = (run: Run, bin: DesktopBinary): Executor => createRouter({ host: null, run, desktop: bin });
