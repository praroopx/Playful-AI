"use client";

import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

/** The window's inner size as "WxH" (a string keeps the snapshot stable between renders). */
export function useWindowSize(fallback: { width: number; height: number }): { width: number; height: number } {
  const size = useSyncExternalStore(
    subscribe,
    () => `${window.innerWidth}x${window.innerHeight}`,
    () => `${fallback.width}x${fallback.height}`,
  );
  const [width, height] = size.split("x").map(Number);
  return { width: width ?? fallback.width, height: height ?? fallback.height };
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
