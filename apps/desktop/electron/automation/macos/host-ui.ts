import type { ExecFailure, ExecResult, Executor, Resolved, Role, Selector } from "@desktop-agent/agent-core";
import { type Candidate, pick } from "../select";
import type { HostClient, HostFailure } from "./host-client";

/** The platform-neutral role families as macOS AX roles. */
const AX_ROLES: Record<Exclude<Role, "any">, string[]> = {
  button: ["AXButton", "AXMenuButton", "AXPopUpButton"],
  text_field: ["AXTextField", "AXTextArea", "AXSearchField", "AXComboBox", "AXSecureTextField"],
  checkbox: ["AXCheckBox", "AXSwitch"],
  menu_item: ["AXMenuItem", "AXMenuBarItem"],
  link: ["AXLink"],
  tab: ["AXRadioButton", "AXTab"],
  row: ["AXRow", "AXCell", "AXOutlineRow"],
  window: ["AXWindow"],
};
export const axInFamily = (role: string, family: Role) => family === "any" || AX_ROLES[family].includes(role);

type Node = { id: string; role: string; name?: string; secure?: boolean; enabled?: boolean };
const asCandidate = (n: Node): Candidate => ({ handle: n.id, role: n.role, name: n.name ?? "", secure: n.secure === true, enabled: n.enabled !== false });
const failure = (e: HostFailure): ExecFailure => ({ ok: false, code: e.code, message: e.message, retry: e.retry });

type UiArgs = { app: string; target: Selector; text?: string };

/**
 * Targeted actions through reze-host (Task 10, R3): resolve a selector against the live app just before acting
 * (ax.find; a few nearby names on failure, never a snapshot), then press or set the value (read back to verify).
 * Menu items are searched in the menu bar, everything else in the front window first, then the whole app.
 */
export function createHostUi(client: HostClient): Required<Pick<Executor, "resolve" | "observe" | "checkEffect">> & { execute: Executor["execute"] } {
  async function find(app: string, selector: Selector, scope: string, signal: AbortSignal) {
    return client.request<{ matches: Node[]; app: { name: string } }>("ax.find", { app: { name: app }, scope, name: selector.name, match: selector.match, maxResults: 50 }, { signal });
  }
  return {
    async resolve(_name, rawArgs, signal) {
      const { app, target } = rawArgs as UiArgs;
      const scopes = target.role === "menu_item" ? ["menubar"] : ["window", "app"];
      let last: { ok: true; target: Resolved } | ExecFailure = { ok: false, code: "NOT_FOUND", message: `I can’t find “${target.name}” in ${app}.`, retry: "safe" };
      for (const scope of scopes) {
        const found = await find(app, target, scope, signal);
        if (!found.ok) {
          if (found.error.code === "NO_WINDOW") continue; // try the whole app
          return failure(found.error);
        }
        // The app the control really belongs to, from the host: policy judges that, not the model's spelling.
        last = pick(found.result.app.name || app, found.result.matches.map(asCandidate), target, axInFamily);
        if (last.ok || last.code !== "NOT_FOUND") return last;
      }
      // Not found anywhere: a few names of the same kind of control, so a re-plan can correct the name.
      const near = await client.request<{ nodes: Node[] }>("ax.read", { app: { name: app }, scope: "window", interactiveOnly: true, maxNodes: 400 }, { signal });
      return near.ok ? pick(app, [], target, axInFamily, near.result.nodes.map(asCandidate)) : last;
    },
    async execute(name, rawArgs, signal, target): Promise<ExecResult> {
      const { app, text } = rawArgs as UiArgs;
      if (!target) return { ok: false, code: "NOT_RESOLVED", message: "The control wasn’t looked up first.", retry: "safe" };
      if (name === "click") {
        const r = await client.request("ax.press", { element: target.handle }, { signal });
        return r.ok ? { ok: true, detail: `Clicked “${target.name}” in ${app}.` } : failure(r.error);
      }
      if (name === "type_text") {
        const r = await client.request<{ verified: boolean }>("ax.setValue", { element: target.handle, value: text }, { signal });
        return r.ok ? { ok: true, detail: `Typed into ${target.name || "the field"} in ${app}.`, verified: r.result.verified } : failure(r.error);
      }
      return { ok: false, code: "NOT_SUPPORTED", message: `${name} isn’t a control action.`, retry: "safe" };
    },
    /**
     * Cooperative Control: after a pause, is an uncertain step's effect already there? Typed text is read back (the
     * host returns at most 200 characters, so longer text cannot be confirmed); a click can never be checked.
     */
    async checkEffect(name, rawArgs, signal, target) {
      const { app, text } = rawArgs as UiArgs;
      if (name !== "type_text" || !target || target.secure || !text || text.length > 200) return "unknown";
      const found = await client.request<{ matches: (Node & { value?: string })[] }>("ax.find", { app: { name: app }, scope: "app", name: target.name, match: "exact", maxResults: 5 }, { signal });
      if (!found.ok) return "unknown";
      const values = found.result.matches.filter((m) => m.role === target.role && !m.secure).map((m) => m.value ?? "");
      if (values.length !== 1) return "unknown";
      return values[0] === text ? "present" : "absent";
    },
    async observe(signal) {
      const r = await client.request<{ name: string }>("apps.frontmost", undefined, { signal });
      return r.ok ? { frontmostApp: r.result.name } : {};
    },
  };
}
