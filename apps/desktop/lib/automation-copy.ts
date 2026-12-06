import type { ActivityKind } from "@desktop-agent/shared";

/** How long main keeps a paused task: agent-core's PAUSE_EXPIRY_MS (a test keeps them equal; the page never imports agent-core). */
export const PAUSE_KEPT_MS = 10 * 60_000;

/** Why it paused, by activity kind only: never what was clicked, typed or where. */
const WHO: Record<ActivityKind, string> = {
  click: "You clicked",
  key: "You typed",
  scroll: "You scrolled",
  focus: "You took over",
  window: "You took over",
  value: "You took over",
  app: "You switched apps",
  gone: "The app closed",
  "screen-locked": "Your Mac locked",
  sleep: "Your Mac went to sleep",
  session: "You switched users",
  "secure-input": "A password field is active",
  "monitor-lost": "I lost track of the screen",
};

export const reasonSentence = (kind: ActivityKind) => `${WHO[kind]}, so I paused.`;
/** The 4 s caption under the notch at the moment of the pause. */
export const pausedCaption = (kind: ActivityKind) => `Paused. ${WHO[kind]}.`;

/** The fixed clock time the task is kept until (no countdown: nothing ticks). */
export const untilLabel = (at: number, options: { locale?: string; timeZone?: string } = {}) =>
  `until ${new Intl.DateTimeFormat(options.locale, { hour: "numeric", minute: "2-digit", ...(options.timeZone ? { timeZone: options.timeZone } : {}) }).format(at)}`;

/** What a screen reader hears when the card arrives. */
export function pausedAnnouncement(task: { reason: ActivityKind; done: string[]; left: string[]; question?: string }) {
  const where = task.question ? `${task.question} Answer and Stop are in the panel.` : "Continue and Stop are in the panel.";
  return `Task paused. ${reasonSentence(task.reason)} ${task.done.length} done, ${task.left.length} left. ${where}`;
}

/** The card's step rows: the 2 most recent done and the next 2 (1 and 1 while a two-line question shows), with counts for the rest. */
export function stepRows(done: string[], left: string[], question: boolean) {
  const shownDone = done.slice(question ? -1 : -2);
  const next = left.slice(0, question ? 1 : 2);
  return { done: shownDone, earlier: done.length - shownDone.length, next, more: left.length - next.length };
}
