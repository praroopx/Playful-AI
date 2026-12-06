import type { ExecFailure, ExecResult, Executor, Resolved, Role, Selector } from "@desktop-agent/agent-core";
import { redactSecrets } from "../../brain/guard";
import type { Run, RunResult } from "../run";
import { type Candidate, pick } from "../select";

/**
 * The accessibility side of the macOS executor: reading an app's controls and clicking or typing in them, through
 * agent-desktop's native binary (headless: it never moves the pointer or takes focus). The npm package's install
 * script is not trusted and never runs; we call the bundled binary directly (vetted in T1).
 */
export type DesktopBinary = { binary: string; helper: string; home: string };
// Method syntax keeps each handler's own argument type (the loop has already checked args against the schema).
type Handler = { handle(args: unknown, signal: AbortSignal, target?: Resolved): Promise<ExecResult> }["handle"];

type TreeNode = { role?: string; name?: string; value?: string; ref_id?: string; states?: string[]; children?: TreeNode[] };
type Envelope = { ok: boolean; data?: Record<string, unknown>; error?: { code?: string; disposition?: { retry?: string } } };

const SHOWN_STATES = new Set(["focused", "disabled", "checked", "selected", "expanded"]);
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
/** The name a control goes by: the one read_app shows and the confirmation repeats. */

/**
 * An indented line per node: `role "name" [states]`, at most `maxLines`. Names and roles only: field values (what
 * is typed or shown in the app) never go to the model (security audit, R3).
 */
export function renderTree(root: TreeNode, maxLines = 120): string {
  const lines: string[] = [];
  let total = 0;
  const walk = (node: TreeNode, depth: number) => {
    total++;
    if (lines.length < maxLines) {
      const states = (node.states ?? []).filter((s) => SHOWN_STATES.has(s));
      lines.push(
        "  ".repeat(depth) +
          [node.role ?? "?", node.name ? `"${clip(node.name.replace(/[\p{Cc}\p{Cf}]/gu, ""), 80)}"` : null, states.length ? `[${states.join(", ")}]` : null]
            .filter(Boolean)
            .join(" "),
      );
    }
    for (const child of node.children ?? []) walk(child, depth + 1);
  };
  walk(root, 0);
  if (total > lines.length) lines.push(`(${total - lines.length} more not shown)`);
  return lines.join("\n");
}

const PLAIN: Record<string, (app: string) => string> = {
  APP_NOT_FOUND: (app) => `${app} isn’t open.`,
  WINDOW_NOT_FOUND: (app) => `${app}’s window isn’t in front. Open it first.`,
  ACTION_NOT_SUPPORTED: (app) => `${app}’s window isn’t in front. Open it first.`,
  STALE_REF: (app) => `${app} changed before I could act. Read it again.`,
  SNAPSHOT_NOT_FOUND: (app) => `${app} changed before I could act. Read it again.`,
  AMBIGUOUS_TARGET: (app) => `More than one control in ${app} matches. Read it again.`,
  POLICY_DENIED: () => "That would take over your keyboard or mouse, which I don’t do.",
};

function failure(result: RunResult, app: string): ExecResult {
  if (!result.ok && result.kind === "timeout") return { ok: false, code: "TIMEOUT", message: `${app} took too long to answer.`, retry: "unsafe" };
  if (!result.ok && result.kind === "aborted") return { ok: false, code: "CANCELLED", message: "Stopped.", retry: "unsafe" };
  const envelope = parse(result.ok ? result.stdout : (result.stdout ?? ""));
  const code = envelope?.error?.code ?? "FAILED";
  return { ok: false, code, message: (PLAIN[code] ?? ((a: string) => `${a} didn’t respond as expected.`))(app), retry: envelope?.error?.disposition?.retry === "safe" ? "safe" : "unsafe" };
}

function parse(stdout: string): Envelope | null {
  try {
    return JSON.parse(stdout) as Envelope;
  } catch {
    return null;
  }
}

/** The platform-neutral role families as agent-desktop roles (its own lower-case names). */
const AD_ROLES: Record<Exclude<Role, "any">, string[]> = {
  button: ["button", "menubutton", "popupbutton"],
  text_field: ["textfield", "textarea", "searchfield", "combobox", "securetextfield"],
  checkbox: ["checkbox", "switch"],
  menu_item: ["menuitem", "menubaritem"],
  link: ["link"],
  tab: ["tab", "radiobutton"],
  row: ["row", "cell"],
  window: ["window"],
};
const adInFamily = (role: string, family: Role) => family === "any" || AD_ROLES[family].includes(role.toLowerCase());
type Match = { ref_id?: string; role?: string; name?: string | null; states?: string[] };
const asCandidate = (m: Match): Candidate => ({
  handle: m.ref_id ?? "",
  role: m.role ?? "",
  name: m.name ?? "",
  secure: /secure/i.test(m.role ?? ""),
  enabled: !(m.states ?? []).includes("disabled"),
});

export type DesktopActions = { handlers: Record<string, Handler>; resolve: NonNullable<Executor["resolve"]> };

export function createDesktopActions(run: Run, bin: DesktopBinary): DesktopActions {
  const env = { AGENT_DESKTOP_MACOS_HELPER_PATH: bin.helper, AGENT_DESKTOP_HOME: bin.home };

  async function call(args: string[], signal: AbortSignal, input?: string): Promise<{ result: RunResult; envelope: Envelope | null }> {
    const result = await run(bin.binary, args, signal, { env, ...(input === undefined ? {} : { input }) });
    return { result, envelope: parse(result.ok ? result.stdout : (result.stdout ?? "")) };
  }

  return {
    /** Fallback resolution through agent-desktop's own `find` (reze-host is the fast path; see host-ui.ts). */
    async resolve(_name, rawArgs, signal) {
      const { app, target } = rawArgs as { app: string; target: Selector };
      const { result, envelope } = await call(["find", "--app", app, "--name", target.name, ...(target.match === "exact" ? ["--exact"] : [])], signal);
      if (!envelope?.ok) return failure(result, app) as ExecFailure;
      const matches = ((envelope.data?.matches as Match[] | undefined) ?? []).map(asCandidate);
      return pick(app, matches, target, adInFamily);
    },
    handlers: {
      async read_app({ app }: { app: string }, signal) {
        const { result, envelope } = await call(["snapshot", "--app", app, "-i", "--compact"], signal);
        const tree = envelope?.ok ? (envelope.data?.tree as TreeNode | undefined) : undefined;
        if (!tree) return failure(result, app);
        const incomplete = envelope?.data?.complete === false ? "\n(This read was incomplete.)" : "";
        return { ok: true, detail: redactSecrets(`${app}’s controls (names for click and type_text):\n${renderTree(tree)}${incomplete}`) };
      },
      async click({ app }: { app: string }, signal, target?: Resolved) {
        if (!target) return { ok: false, code: "NOT_RESOLVED", message: "The control wasn’t looked up first.", retry: "safe" };
        const { result, envelope } = await call(["click", target.handle], signal);
        if (!envelope?.ok) return failure(result, app);
        return { ok: true, detail: `Clicked “${target.name}” in ${app}${envelope.data?.effect === "observed" ? ", and the app changed" : ""}.` };
      },
      async type_text({ app, text }: { app: string; text: string }, signal, target?: Resolved) {
        if (!target) return { ok: false, code: "NOT_RESOLVED", message: "The control wasn’t looked up first.", retry: "safe" };
        // set-value replaces the contents (as type_text promises); stdin keeps the text out of process arguments.
        const typed = await call(["set-value", target.handle, "--stdin"], signal, text);
        if (!typed.envelope?.ok) return failure(typed.result, app);
        const read = await call(["get", target.handle, "--property", "value"], signal);
        const value = read.envelope?.ok ? String(read.envelope.data?.value ?? "") : "";
        return { ok: true, detail: `Typed into ${target.name || "the field"} in ${app}.`, verified: value.trim() === text.trim() };
      },
    },
  };
}
