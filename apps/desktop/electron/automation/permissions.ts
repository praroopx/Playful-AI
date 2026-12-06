import type { ExecResult, Executor } from "@desktop-agent/agent-core";

type ResolveResult = Awaited<ReturnType<NonNullable<Executor["resolve"]>>>;

/**
 * Turns reze-host's `permissions` answer (or HostClient.start()'s axTrusted) into one plain sentence Reze can say
 * and show. Only words: nothing here prompts macOS or opens System Settings.
 */
export type PermissionInput = {
  /** Accessibility trust (`permissions().accessibility` or `start().axTrusted`). */
  accessibility: boolean;
  /** Per bundle id: "granted", "denied", "not-determined", "not-running" or "unknown(<status>)", as reze-host reports. */
  automation?: Record<string, string>;
  /** Display names by bundle id ("com.apple.Music" → "Music"); the bundle id is used when missing. */
  names?: Record<string, string>;
};

const AUTOMATION = "System Settings → Privacy & Security → Automation";

/** "Music", "Music and Mail", "Music, Mail and Notes". */
const list = (apps: string[]) => (apps.length < 2 ? apps.join("") : `${apps.slice(0, -1).join(", ")} and ${apps.at(-1)}`);

/** The most blocking missing permission as one sentence, or null when nothing is missing. */
export function permissionLine(input: PermissionInput): string | null {
  if (!input.accessibility) {
    return "I need the Accessibility permission to use your apps. Open System Settings → Privacy & Security → Accessibility and turn on Playful AI.";
  }
  const apps = (match: (status: string) => boolean) =>
    Object.entries(input.automation ?? {})
      .filter(([, status]) => match(status))
      .map(([id]) => input.names?.[id] ?? id);
  const denied = apps((s) => s === "denied");
  if (denied.length) return `macOS blocked me from controlling ${list(denied)}. Allow it in ${AUTOMATION}.`;
  const ask = apps((s) => s === "not-determined");
  if (ask.length) return `macOS will ask whether I may control ${list(ask)}. Click OK so I can do it.`;
  // "not-running" isn't a missing permission: the app gets opened and macOS answers then.
  const unknown = apps((s) => s.startsWith("unknown"));
  if (unknown.length) return `I couldn’t check whether I may control ${list(unknown)}. If it doesn’t work, look in ${AUTOMATION}.`;
  return null;
}

/**
 * Apps Reze never reads or acts in: only the password stores, so no password ever goes to Groq. The user wants Reze
 * to read their messages (2026-12-06: "If he can't read my messages then this whole project is crap"), so chat apps
 * (Messages, WhatsApp, …) are NOT on it. agent-core's policy refuses any step aimed at these, by name or real element.
 */
export const NEVER_READ: readonly string[] = ["1Password", "Keychain Access", "Passwords"];

/** The executor, with a missing permission explained in plain words (what to switch on, where) instead of a code. */
export function withPermissionWords(executor: Executor): Executor {
  const explain = <R extends ExecResult | ResolveResult>(result: R, args: unknown): R => {
    if (result.ok) return result;
    const app = typeof (args as { app?: unknown })?.app === "string" ? (args as { app: string }).app : "that app";
    const words =
      result.code === "ACCESSIBILITY_DENIED"
        ? permissionLine({ accessibility: false })
        : result.code === "AUTOMATION_DENIED"
          ? permissionLine({ accessibility: true, automation: { [app]: "denied" } })
          : null;
    return words ? { ...result, message: words } : result;
  };
  return {
    ...executor,
    execute: async (name, args, signal, target) => explain(await executor.execute(name, args, signal, target), args),
    ...(executor.resolve ? { resolve: async (name: string, args: unknown, signal: AbortSignal) => explain(await executor.resolve!(name, args, signal), args) } : {}),
  };
}
