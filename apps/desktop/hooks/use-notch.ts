"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { getDesktopApi } from "@/lib/desktop-api";
import { CLOSED, notchReducer } from "@/lib/notch-state";
import type { NotchMode } from "@desktop-agent/shared";

/** The pointer must rest this long before hover opens the panel (avoids opening on a pass-by). */
const HOVER_OPEN_MS = 200;
/** The pointer must stay away this long before a hover-opened panel closes. */
const LEAVE_CLOSE_MS = 450;
/** Matches the close transition in notch.module.css; the window shrinks only after it. */
const CLOSE_MOTION_MS = 320;

/** Window sizes from small to large; growing happens before the animation, shrinking after it. */
const SIZE_RANK: Record<NotchMode, number> = { closed: 0, caption: 1, open: 2, paused: 3 };

/**
 * Owns the panel's open state and keeps the Electron window in step: the panel wins, then the voice
 * caption, then the closed pill. Grow = resize the window first, then animate; shrink = animate first,
 * then resize the window. While a task is paused the open panel is the taller paused card (P4); a confirmation
 * (R5) opens the panel, holds it open at the open size and wins over the paused card.
 */
export function useNotch(caption = false, taskPaused = false, confirming = false) {
  const [state, dispatch] = useReducer(notchReducer, CLOSED);
  const [windowMode, setWindowMode] = useState<NotchMode>("closed");
  const [focusRequests, setFocusRequests] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const target: NotchMode = state.open ? (taskPaused && !confirming ? "paused" : "open") : caption ? "caption" : "closed";
  // Read by the Escape listener, which is set up once.
  const paused = useRef(taskPaused);
  useEffect(() => {
    paused.current = taskPaused;
  }, [taskPaused]);
  const current = useRef<NotchMode>("closed");

  // R5: the panel opens and stays pinned while a confirmation waits; once it is over, leaving closes it as usual.
  useEffect(() => dispatch({ type: confirming ? "confirmOpened" : "confirmClosed" }), [confirming]);

  useEffect(() => {
    const api = getDesktopApi();
    let cancelled = false;
    const growing = SIZE_RANK[target] > SIZE_RANK[current.current];
    current.current = target;
    if (growing) {
      void (api ? api.setNotchMode(target) : Promise.resolve()).then(() => {
        if (!cancelled) requestAnimationFrame(() => setWindowMode(target));
      });
      return () => {
        cancelled = true;
      };
    }
    setWindowMode(target);
    const shrink = setTimeout(() => void api?.setNotchMode(target), CLOSE_MOTION_MS);
    return () => clearTimeout(shrink);
  }, [target]);

  useEffect(() => {
    // P2/P3 rule: while a task is paused, Escape does nothing (the reducer keeps the panel as it is).
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && dispatch({ type: "escape", taskPaused: paused.current });
    window.addEventListener("keydown", onKey);
    const unsubscribe = getDesktopApi()?.onNotchOpenRequested(() => {
      dispatch({ type: "openRequested" });
      setFocusRequests((n) => n + 1);
    });
    return () => {
      window.removeEventListener("keydown", onKey);
      unsubscribe?.();
    };
  }, []);

  const later = useCallback((ms: number, run: () => void) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(run, ms);
  }, []);

  return {
    /** True once the window is big enough to show the open panel (or the paused card). */
    open: windowMode === "open" || windowMode === "paused",
    /** True once the window is big enough for the paused card. */
    pausedCard: windowMode === "paused",
    /** True once the window is big enough to show the voice caption (and the panel is not open). */
    caption: windowMode === "caption",
    /** Changes each time the Dock asks for the task box to take focus. */
    focusRequests,
    pointerEnter: () => later(HOVER_OPEN_MS, () => dispatch({ type: "hoverIntent" })),
    pointerLeave: () => later(LEAVE_CLOSE_MS, () => dispatch({ type: "leaveIntent" })),
    inputFocused: () => dispatch({ type: "inputFocused" }),
    inputBlurred: () => dispatch({ type: "inputBlurred" }),
    /** The paused card's close control: hides the panel only. */
    close: () => dispatch({ type: "closeRequested" }),
  };
}
