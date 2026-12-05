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
const SIZE_RANK: Record<NotchMode, number> = { closed: 0, caption: 1, open: 2 };

/**
 * Owns the panel's open state and keeps the Electron window in step: the panel wins, then the voice
 * caption, then the closed pill. Grow = resize the window first, then animate; shrink = animate first,
 * then resize the window.
 */
export function useNotch(caption = false) {
  const [state, dispatch] = useReducer(notchReducer, CLOSED);
  const [windowMode, setWindowMode] = useState<NotchMode>("closed");
  const [focusRequests, setFocusRequests] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const target: NotchMode = state.open ? "open" : caption ? "caption" : "closed";
  const current = useRef<NotchMode>("closed");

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
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && dispatch({ type: "escape" });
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
    /** True once the window is big enough to show the open panel. */
    open: windowMode === "open",
    /** True once the window is big enough to show the voice caption (and the panel is not open). */
    caption: windowMode === "caption",
    /** Changes each time the Dock asks for the task box to take focus. */
    focusRequests,
    pointerEnter: () => later(HOVER_OPEN_MS, () => dispatch({ type: "hoverIntent" })),
    pointerLeave: () => later(LEAVE_CLOSE_MS, () => dispatch({ type: "leaveIntent" })),
    inputFocused: () => dispatch({ type: "inputFocused" }),
    inputBlurred: () => dispatch({ type: "inputBlurred" }),
  };
}
