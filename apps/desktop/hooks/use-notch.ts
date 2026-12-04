"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { getDesktopApi } from "@/lib/desktop-api";
import { CLOSED, notchReducer } from "@/lib/notch-state";

/** The pointer must rest this long before hover opens the panel (avoids opening on a pass-by). */
const HOVER_OPEN_MS = 200;
/** The pointer must stay away this long before a hover-opened panel closes. */
const LEAVE_CLOSE_MS = 450;
/** Matches the close transition in notch.module.css; the window shrinks only after it. */
const CLOSE_MOTION_MS = 320;

/**
 * Owns the panel's open state and keeps the Electron window in step:
 * open = grow the window first, then animate; close = animate first, then shrink the window.
 */
export function useNotch() {
  const [state, dispatch] = useReducer(notchReducer, CLOSED);
  const [windowOpen, setWindowOpen] = useState(false);
  const [focusRequests, setFocusRequests] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const api = getDesktopApi();
    let cancelled = false;
    if (state.open) {
      void (api ? api.setNotchOpen(true) : Promise.resolve()).then(() => {
        if (!cancelled) requestAnimationFrame(() => setWindowOpen(true));
      });
      return () => {
        cancelled = true;
      };
    }
    const shrink = setTimeout(() => {
      setWindowOpen(false);
      void api?.setNotchOpen(false);
    }, CLOSE_MOTION_MS);
    return () => clearTimeout(shrink);
  }, [state.open]);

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
    open: state.open && windowOpen,
    /** Changes each time the shortcut asks for the task box to take focus. */
    focusRequests,
    pointerEnter: () => later(HOVER_OPEN_MS, () => dispatch({ type: "hoverIntent" })),
    pointerLeave: () => later(LEAVE_CLOSE_MS, () => dispatch({ type: "leaveIntent" })),
    inputFocused: () => dispatch({ type: "inputFocused" }),
    inputBlurred: () => dispatch({ type: "inputBlurred" }),
  };
}
