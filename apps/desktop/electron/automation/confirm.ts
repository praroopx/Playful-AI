import { type AutomationAnswer, type AutomationConfirm, type AutomationEvent, AutomationEventSchema } from "@desktop-agent/shared";
import { redactSecrets } from "../brain/guard";

/**
 * R5's confirmation gate: agent-core's `confirm(text, signal)` on one side, the renderer's validated answer on the
 * other. Only Return in the open panel answers (the renderer sends the pending id); a spoken "yes" never reaches here.
 * One pending confirmation at a time; it ends exactly once (yes, no, timeout or abort) with a `confirm-closed` event.
 * No Electron import, so it is tested with fake timers.
 */
export type ConfirmGateDeps = {
  /** To the renderer (validated here first). */
  emit(event: AutomationEvent): void;
  timers?: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
  timeoutMs?: number;
  /**
   * Main's own record of the panel's key presses (Electron's before-input-event). When given, a "yes" counts only
   * after a deliberate Return there (review finding 4): the page's word alone is never enough.
   */
  keys?: { now(): number; seen(): readonly KeyPress[] };
};

/** One key press in the panel, as main saw it: only whether it was Return, never which other key. */
export type KeyPress = { at: number; key: "Enter" | "other"; repeat: boolean; modified: boolean };
/** Return counts only once the card has arrived (it fades in over 400 ms) ... */
export const ARM_MS = 400;
/** ... and only when no other key came in the 800 ms before it (typing that spills into the panel is not a yes). */
export const QUIET_MS = 800;

/** Was there a plain, fresh Return in the panel at least ARM_MS after the card came, with no other key just before it? */
export function deliberateReturn(keys: readonly KeyPress[], shownAt: number): boolean {
  return keys.some(
    (k) =>
      k.key === "Enter" &&
      !k.repeat &&
      !k.modified &&
      k.at >= shownAt + ARM_MS &&
      !keys.some((o) => o !== k && o.at < k.at && o.at >= k.at - QUIET_MS),
  );
}

/** The longest text a confirmation carries. Longer is refused, never clipped: the user approves only what they can read. */
export const MAX_CONFIRM_CHARS = 200;

export function createConfirmGate(deps: ConfirmGateDeps) {
  const timers = deps.timers ?? { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };
  const timeoutMs = deps.timeoutMs ?? 60_000;
  let pending: { id: string; shownAt: number; finish(yes: boolean): void } | null = null;

  return {
    confirm(text: string, signal: AbortSignal): Promise<boolean> {
      if (signal.aborted) return Promise.resolve(false);
      const shown = redactSecrets(text);
      // The user approves exactly what will happen: text too long to show whole, or with a secret the card would hide,
      // is a "no", never a clipped or "[hidden]" yes (R5 review).
      if (shown.length > MAX_CONFIRM_CHARS || shown !== text) return Promise.resolve(false);
      pending?.finish(false); // a new confirmation first closes the old one as "no"
      const id = crypto.randomUUID();
      const event = AutomationEventSchema.parse({ type: "confirm", id, text: shown });
      return new Promise<boolean>((resolve) => {
        let done = false;
        const finish = (yes: boolean) => {
          if (done) return;
          done = true;
          timers.clear(timer);
          signal.removeEventListener("abort", onAbort);
          if (pending === entry) pending = null;
          deps.emit(AutomationEventSchema.parse({ type: "confirm-closed", id }));
          resolve(yes);
        };
        const onAbort = () => finish(false);
        const entry = { id, shownAt: deps.keys?.now() ?? 0, finish };
        pending = entry;
        const timer = timers.set(() => finish(false), timeoutMs);
        signal.addEventListener("abort", onAbort, { once: true });
        deps.emit(event);
      });
    },

    /** From IPC (already parsed): only the pending id is accepted, once. */
    answer(request: AutomationConfirm): AutomationAnswer {
      if (!pending || pending.id !== request.id) return { accepted: false };
      if (request.yes && deps.keys && !deliberateReturn(deps.keys.seen(), pending.shownAt)) return { accepted: false };
      pending.finish(request.yes);
      return { accepted: true };
    },

    get pendingId(): string | null {
      return pending?.id ?? null;
    },
  };
}
