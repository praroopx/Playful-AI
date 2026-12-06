import { type AutomationAnswer, type AutomationConfirm, AutomationConfirmSchema, AutomationResumeSchema, AutomationStopSchema, parseInput } from "@desktop-agent/shared";

/**
 * The renderer's two Cooperative Control requests, as plain handlers so they are unit-tested without Electron
 * (ipc.ts registers them). Order is fixed: the sender is checked first, then the input is parsed strictly, and only
 * then does main decide. The renderer can only name a paused task's id (and answer the uncertain-step question):
 * it can never resume on its own authority or clear reze-host's latch.
 */
export type AutomationControl = {
  resume(request: { id: string; uncertain?: "happened" | "redo" }): Promise<AutomationAnswer>;
  stop(request: { id: string }): AutomationAnswer;
  /** R5: the answer to the pending confirmation (main's ConfirmGate). Absent: every answer is refused. */
  confirm?(request: AutomationConfirm): AutomationAnswer;
  /** The held paused task's id, if any: main grants the paused card's window size only while there is one. */
  readonly pausedId: string | null;
};

export function automationIpc<E>(isTrusted: (event: E) => boolean, control: Pick<AutomationControl, "resume" | "stop" | "confirm">) {
  const assertTrusted = (event: E) => {
    if (!isTrusted(event)) throw new Error("Blocked IPC call from an untrusted sender");
  };
  return {
    async resume(event: E, value: unknown): Promise<AutomationAnswer> {
      assertTrusted(event);
      const { accepted } = await control.resume(parseInput(AutomationResumeSchema, value));
      return { accepted }; // only whether it was accepted: no plan, result or screen text crosses back
    },
    stop(event: E, value: unknown): AutomationAnswer {
      assertTrusted(event);
      return { accepted: control.stop(parseInput(AutomationStopSchema, value)).accepted };
    },
    /** R5: yes or no to the pending confirmation; main's gate accepts only its own pending id, once. */
    confirm(event: E, value: unknown): AutomationAnswer {
      assertTrusted(event);
      const request = parseInput(AutomationConfirmSchema, value);
      return { accepted: control.confirm?.(request).accepted ?? false };
    },
  };
}
