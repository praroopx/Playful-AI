import { CATALOG, type Executor } from "@desktop-agent/agent-core";
import type { ActivityKind, AutomationEvent } from "@desktop-agent/shared";
import { CooperativeControl, type CooperativeDeps } from "./cooperative";

/**
 * TEST ONLY (unpackaged + PLAYFUL_E2E=1; scripts/smoke-pause.ts): fake tasks that drive the paused card (P4) and the
 * confirm card (R5) end to end. A fake host and a fake executor: they touch no app, no reze-host and no screen. The
 * real CooperativeControl, agent-core, confirm gate and IPC run unchanged.
 *   "pause":    three set_volume steps; the "person" acts during step 1.
 *   "question": the same, acting during step 2 with an unknown outcome, so step 2 is uncertain.
 *   "confirm":  one click on “Delete” in Test App, which always needs the user's Return (main's real confirm gate).
 * The executor is fake: the volume never changes and nothing is clicked.
 */
export type E2ETask = "pause" | "question" | "confirm";
const volume = (level: number) => ({ action: "set_volume", args: { level } });

export function createPauseE2E(deps: { emit: (event: AutomationEvent) => void; cancel: CooperativeDeps["cancel"]; confirm: (text: string, signal: AbortSignal) => Promise<boolean> }) {
  let activity: (kind: ActivityKind) => void = () => {};
  const control = new CooperativeControl({
    host: { request: async () => ({ ok: true }), onEvent: (listener) => ((activity = listener), () => {}) },
    emit: deps.emit,
    ...(deps.cancel ? { cancel: deps.cancel } : {}),
  });
  let last: string | null = null;
  return {
    control,
    /** How the last fake task ended ("finished", "declined", "paused", …), or null while one runs. */
    lastResult: () => last,
    start(task: E2ETask): void {
      let executed = 0;
      let interrupted = false;
      const clicked: string[] = [];
      const executor: Executor = {
        resolve: async (_name, args) => {
          const name = (args as { target: { name: string } }).target.name;
          return { ok: true, target: { handle: name, app: "Test App", role: "AXButton", name } };
        },
        observe: async () => ({ frontmostApp: "Test App" }),
        execute: async (name) => {
          executed++;
          if (name === "click") clicked.push("click");
          // Interrupted once; the resumed run goes on to the end.
          if (task !== "confirm" && !interrupted && executed === (task === "question" ? 2 : 1)) {
            interrupted = true;
            activity("click");
            return task === "question" ? { ok: true, detail: "clicked", verified: false } : { ok: true, detail: "clicked", verified: true };
          }
          return { ok: true, detail: "done", verified: true };
        },
      };
      last = null;
      void control
        .run({
          catalog: CATALOG,
          executor,
          confirm: deps.confirm,
          neverRead: [],
          signal: new AbortController().signal,
          plan: task === "confirm" ? { steps: [{ action: "click", args: { app: "Test App", target: { name: "Delete" } } }] } : { steps: [volume(20), volume(40), volume(60)] },
        })
        .then((r) => (last = `${r.stopped}${task === "confirm" ? ` (clicks: ${clicked.length})` : ""}`));
    },
  };
}
