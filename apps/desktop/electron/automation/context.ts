import { onNeverRead } from "@desktop-agent/agent-core";
import { redactSecrets } from "../brain/guard";
import type { HostClient } from "./macos/host-client";

export type ContextDeps = {
  /** null on non-macOS or when the host is disabled. */
  host: Pick<HostClient, "request"> | null;
  neverRead: () => readonly string[];
  /** The whole lookup's budget: a slower host gives no context rather than a late reply. */
  timeoutMs?: number;
};

const MAX_TITLE = 80;

/**
 * One line for the system prompt naming the front app and its front window's title, and nothing else from the screen.
 * An app on the Never-read list is not named and its window is never read. Any failure or a slow host gives null.
 */
export function createContextProvider({ host, neverRead, timeoutMs = 150 }: ContextDeps): { now(signal: AbortSignal): Promise<string | null> } {
  return {
    async now(signal) {
      if (!host || signal.aborted) return null;
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
      const opts = { signal: deadline, timeoutMs };
      const lookup = (async () => {
        const front = await host.request<{ name?: unknown; pid?: unknown }>("apps.frontmost", undefined, opts);
        if (!front.ok || typeof front.result.name !== "string" || !front.result.name.trim() || typeof front.result.pid !== "number") return null;
        const name = front.result.name.trim();
        if (onNeverRead(name, neverRead())) return "The user is in a private app.";
        if (deadline.aborted) return null;
        // The window itself is the walk's first node; its name is the title.
        const win = await host.request<{ nodes?: { name?: unknown }[] }>("ax.read", { app: { pid: front.result.pid }, scope: "window", maxNodes: 1, maxDepth: 1 }, opts);
        if (!win.ok && win.error.code !== "NO_WINDOW") return null;
        const raw = win.ok ? win.result.nodes?.[0]?.name : undefined;
        // Collapsed to one line: a page title is someone else's text and must not shape the prompt.
        // Invisible format and control characters out (they can hide text from the person), one line, secrets hidden.
        const title = typeof raw === "string" ? redactSecrets(raw.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim()) : "";
        if (!title) return `The user is in ${name}.`;
        const capped = title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1).trimEnd()}…` : title;
        return `The user is in ${name}, window “${capped}”.`;
      })().catch(() => null);
      const late = new Promise<null>((resolve) => {
        if (deadline.aborted) resolve(null);
        deadline.addEventListener("abort", () => resolve(null), { once: true });
      });
      return Promise.race([lookup, late]);
    },
  };
}
