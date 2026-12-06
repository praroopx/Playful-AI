"use client";

import { useCallback, useEffect, useReducer } from "react";
import { AutomationEventSchema } from "@desktop-agent/shared";
import { confirmReducer, NONE } from "@/lib/confirm-state";
import { getDesktopApi } from "@/lib/desktop-api";

/**
 * The confirmation a sensitive step waits on (R5). Listens to main's events (checked again here) and sends the
 * person's answer; it never answers on its own, and never holds more than main's id and text.
 */
export function useConfirm() {
  const [state, dispatch] = useReducer(confirmReducer, NONE);

  useEffect(
    () =>
      getDesktopApi()?.onAutomationEvent((raw) => {
        const parsed = AutomationEventSchema.safeParse(raw);
        if (parsed.success) dispatch({ type: "event", event: parsed.data }); // anything else is dropped
      }),
    [],
  );

  /** Only from Return (yes) or Cancel / Escape (no) while the card is shown in the open panel. */
  const answer = useCallback((id: string, yes: boolean) => {
    dispatch({ type: "sent", id });
    // Accepted: main's confirm-closed takes the card away. Refused or failed: it goes now.
    void (getDesktopApi()?.confirmAutomation({ id, yes }) ?? Promise.resolve({ accepted: false })).then(
      (reply) => reply.accepted || dispatch({ type: "refused", id }),
      () => dispatch({ type: "refused", id }),
    );
  }, []);

  return { asking: state.kind === "asking" ? state : null, answer };
}
