import { redactSecrets } from "../../brain/guard";

/** One node of reze-host's ax.read: depth, role and what it shows (value is never sent for password fields). */
export type AxNode = { id: string; depth: number; role: string; name?: string; value?: string; focused?: boolean; enabled?: boolean; secure?: boolean };

/** Containers that say nothing by themselves: left out unless they carry a name or value. */
const SILENT = new Set(["AXGroup", "AXUnknown", "AXScrollArea", "AXSplitGroup", "AXLayoutArea", "AXLayoutItem", "AXSplitter", "AXScrollBar", "AXValueIndicator"]);
const MAX_CHARS = 8_000;

const short = (role: string) =>
  role === "AXSecureTextField" ? "password field" : role === "AXStaticText" ? "text" : role.replace(/^AX/, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
const clip = (s: string, max = 300) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/**
 * What a person sees in an app's front window, as indented lines for the model: text (messages, page text) and
 * controls with their names. The user asked for Reze to read their messages and browser (2026-12-06), so values are
 * included; password fields show only that they are one; secrets are hidden; it is cut at 8,000 characters.
 */
export function renderAppText(app: string, nodes: readonly AxNode[]): string {
  const lines: string[] = [];
  const base = Math.min(...nodes.map((x) => x.depth), 0) || 0;
  let chars = 0;
  let last = "";
  for (const node of nodes) {
    const name = node.name?.trim() ?? "";
    const value = node.secure ? "" : (node.value?.trim() ?? "");
    if (SILENT.has(node.role) && !name && !value) continue;
    const indent = "  ".repeat(Math.max(0, Math.min(node.depth - base, 12)));
    let line: string;
    if (node.role === "AXStaticText") {
      if (!value && !name) continue;
      line = `${indent}text: ${clip(value || name)}`;
    } else {
      line = `${indent}${short(node.role)}${name ? ` "${clip(name, 120)}"` : ""}${value && value !== name ? ` = ${clip(value)}` : ""}`;
      if (node.focused) line += " [focused]";
      if (node.enabled === false) line += " [disabled]";
    }
    if (line.trim() === last.trim()) continue; // the same text twice in a row
    if (chars + line.length > MAX_CHARS) {
      lines.push("(There is more on screen; this is the start of it.)");
      break;
    }
    lines.push(line);
    chars += line.length + 1;
    last = line;
  }
  return redactSecrets([`${app}’s window (what is on it, and controls for click and type_text):`, ...lines].join("\n"));
}
