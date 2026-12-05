"use client";

import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

let lastClosedHeight = 32;

/**
 * The closed pill's height (the menu bar's, on a notched Mac), remembered while the window is open
 * and taller. The window is exactly `pillWidth` wide only when closed, which is when it is read.
 */
export function useClosedPillHeight(pillWidth: number): number {
  return useSyncExternalStore(
    subscribe,
    () => {
      if (window.innerWidth === pillWidth) lastClosedHeight = window.innerHeight;
      return lastClosedHeight;
    },
    () => lastClosedHeight,
  );
}
