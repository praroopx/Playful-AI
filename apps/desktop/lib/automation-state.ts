import type { ActivityKind, AutomationEvent } from "@desktop-agent/shared";
import { PAUSE_KEPT_MS } from "./automation-copy";

/**
 * What the notch shows about a Cooperative Control task (P4), kept pure so it is unit-tested; use-automation owns
 * the subscription. It changes only on main's word (an event, or a refusal of a click): nothing here starts,
 * resumes or stops a task by itself, and there is no timer. Main validated every event; the hook checks it again.
 */
export type PausedTask = { id: string; reason: ActivityKind; done: string[]; left: string[]; question?: string; until: number };

export type AutomationView =
  | { kind: "idle" }
  /** sending: Continue, an answer or Stop was clicked; the controls wait for main. */
  | { kind: "paused"; task: PausedTask; sending: boolean }
  /** A resumed run is going; Escape (main's global claim) stops it. */
  | { kind: "running"; id: string }
  /** Main's last words about the task (stopped, expired, finished), or a refusal, said once. */
  | { kind: "said"; text: string };

export type AutomationAction =
  | { type: "event"; event: AutomationEvent; now: number }
  | { type: "sent"; id: string }
  | { type: "refused"; id: string }
  | { type: "seen" };

export const IDLE: AutomationView = { kind: "idle" };
export const REFUSED_LINE = "That task can’t continue anymore.";

const heldId = (view: AutomationView) => (view.kind === "paused" ? view.task.id : view.kind === "running" ? view.id : null);

export function automationReducer(view: AutomationView, action: AutomationAction): AutomationView {
  switch (action.type) {
    case "event": {
      const e = action.event;
      if (e.type === "paused") {
        // The same task asking again (after Continue) keeps the checkpoint's first expiry.
        const until = view.kind === "paused" && view.task.id === e.id ? view.task.until : action.now + PAUSE_KEPT_MS;
        const { id, reason, done, left, question } = e;
        return { kind: "paused", task: { id, reason, done, left, ...(question === undefined ? {} : { question }), until }, sending: false };
      }
      if (e.type === "confirm" || e.type === "confirm-closed") return view; // confirmations have their own state (R5)
      if (heldId(view) !== e.id) return view;
      return e.type === "resumed" ? { kind: "running", id: e.id } : { kind: "said", text: e.say };
    }
    case "sent":
      return view.kind === "paused" && view.task.id === action.id ? { ...view, sending: true } : view;
    case "refused":
      return view.kind === "paused" && view.task.id === action.id ? { kind: "said", text: REFUSED_LINE } : view;
    case "seen":
      return view.kind === "said" ? IDLE : view;
  }
}
