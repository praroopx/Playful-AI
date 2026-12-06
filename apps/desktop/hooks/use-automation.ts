"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { type ActivityKind, AutomationEventSchema } from "@desktop-agent/shared";
import { automationReducer, IDLE } from "@/lib/automation-state";
import { getDesktopApi } from "@/lib/desktop-api";

/** How long the caption under the notch says why it paused. */
const PAUSE_CAPTION_MS = 4000;

/**
 * A Cooperative Control task as the notch sees it (P4). Listens to main's events (checked again here) and sends
 * the person's explicit choices; it never sends anything on its own, and never holds more than an id.
 */
export function useAutomation(on: { paused?: () => void; resumed?: () => void } = {}) {
  const [view, dispatch] = useReducer(automationReducer, IDLE);
  /** The kind of the pause just announced, for the 4 s caption; null otherwise. */
  const [justPaused, setJustPaused] = useState<ActivityKind | null>(null);
  const lastPaused = useRef<string | null>(null);
  // The notch's one-off reactions (a blink on a new pause, a glance on carrying on), called from the event itself.
  const moments = useRef(on);
  useEffect(() => {
    moments.current = on;
  });

  useEffect(() => {
    let caption: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = getDesktopApi()?.onAutomationEvent((raw) => {
      const parsed = AutomationEventSchema.safeParse(raw);
      if (!parsed.success) return; // main validated it already; anything else is dropped
      const event = parsed.data;
      dispatch({ type: "event", event, now: Date.now() });
      if (event.type === "resumed") moments.current.resumed?.();
      // Only a new task's pause is announced: the same task asking again after Continue is already in front of you.
      if (event.type !== "paused" || event.id === lastPaused.current) return;
      lastPaused.current = event.id;
      moments.current.paused?.();
      setJustPaused(event.reason);
      clearTimeout(caption);
      caption = setTimeout(() => setJustPaused(null), PAUSE_CAPTION_MS);
    });
    return () => {
      clearTimeout(caption);
      unsubscribe?.();
    };
  }, []);

  const answer = useCallback((request: Promise<{ accepted: boolean }> | undefined, id: string) => {
    dispatch({ type: "sent", id });
    // Accepted: main's own events move the card on. Refused or failed: the card goes, with a plain line.
    void (request ?? Promise.resolve({ accepted: false })).then(
      (reply) => reply.accepted || dispatch({ type: "refused", id }),
      () => dispatch({ type: "refused", id }),
    );
  }, []);

  return {
    view,
    /** The 4 s caption's kind, while a pause is being announced. */
    justPaused: view.kind === "paused" ? justPaused : null,
    /** Continue, or an answer about the uncertain step. Only ever on the person's click. */
    resume: (id: string, uncertain?: "happened" | "redo") =>
      answer(getDesktopApi()?.resumeAutomation(uncertain ? { id, uncertain } : { id }), id),
    /** Stop: ends the paused task for good. */
    stop: (id: string) => answer(getDesktopApi()?.stopAutomation({ id }), id),
    /** The last words were shown in an open panel that has now closed. */
    seen: () => dispatch({ type: "seen" }),
  };
}
