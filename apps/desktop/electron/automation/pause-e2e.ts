import { CATALOG, type Executor } from "@desktop-agent/agent-core";
import type { ActivityKind, AutomationEvent } from "@desktop-agent/shared";
import { CooperativeControl, type CooperativeDeps } from "./cooperative";

/**
 * TEST ONLY (unpackaged + PLAYFUL_E2E=1; scripts/smoke-pause.ts): a fake three-step task that pauses after its
 * first step, so the paused card (P4) can be driven end to end before R4/R5 connect real runs. A fake host and a
 * fake executor: it touches no app, no reze-host and no screen. The real CooperativeControl, agent-core and IPC
 * run unchanged. Confirmation always says no (fail closed, like the app until R4/R5 bring the Return step).
 */
// set_volume needs no confirmation (click and type_text always do, and confirmation here always says no). The
// executor is fake, so the volume never changes.
const volume = (level: number) => ({ action: "set_volume", args: { level } });

export function createPauseE2E(deps: { emit: (event: AutomationEvent) => void; cancel: CooperativeDeps["cancel"] }) {
  let activity: (kind: ActivityKind) => void = () => {};
  const control = new CooperativeControl({
    host: { request: async () => ({ ok: true }), onEvent: (listener) => ((activity = listener), () => {}) },
    emit: deps.emit,
    ...(deps.cancel ? { cancel: deps.cancel } : {}),
  });
  return {
    control,
    /** Starts the fake task; `question`: the person "acts" while step 2 is in flight, so step 2 is uncertain. */
    start(options: { question: boolean }): void {
      let executed = 0;
      let interrupted = false;
      const executor: Executor = {
        execute: async () => {
          executed++;
          // Interrupted once; the resumed run goes on to the end.
          if (!interrupted && executed === (options.question ? 2 : 1)) {
            interrupted = true;
            activity("click");
            return options.question ? { ok: true, detail: "clicked", verified: false } : { ok: true, detail: "clicked", verified: true };
          }
          return { ok: true, detail: "clicked", verified: true };
        },
      };
      void control.run({
        catalog: CATALOG,
        executor,
        confirm: async () => false, // fail closed: the Return step is R4/R5
        neverRead: [],
        signal: new AbortController().signal,
        plan: { steps: [volume(20), volume(40), volume(60)] },
      });
    },
  };
}
