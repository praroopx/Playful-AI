import type { NotchMode } from "@desktop-agent/shared";
import type { Display, Rectangle } from "electron";

/** Pure maths for where the notch window sits. No `electron` runtime import, so it is unit-tested. */

export type DisplayInfo = Pick<Display, "bounds" | "workArea" | "internal">;
export type { NotchMode };

/** The notch plus an ear on each side: eyes on the left, the voice waveform on the right. */
export const PILL_WIDTH = 260;
const PILL_HEIGHT_NO_NOTCH = 32;
/** The open panel: just the task box and, when it has something to say, one line under it (the renderer draws the box alone 84 tall). */
export const OPEN_SIZE = { width: 340, height: 106 } as const;
/** The paused-task card (Cooperative Control, P4): reason, up to 4 step rows or a question, and the controls. */
export const PAUSED_SIZE = { width: 340, height: 196 } as const;
/** The voice caption: the pill grown down by two lines of text, as wide as the panel. */
export const CAPTION_SIZE = { width: 340, height: 84 } as const;

/** Electron has no notch API; notched Macs report a built-in display with a menu bar of 30pt or more. */
export function hasNotch(display: DisplayInfo, platform: NodeJS.Platform): boolean {
  const menuBarHeight = display.workArea.y - display.bounds.y;
  return platform === "darwin" && display.internal && menuBarHeight >= 30;
}

/**
 * The window is always OPEN_SIZE.width wide at the same x; only its height changes with the mode. Changing x
 * and width together made macOS show one stale frame on close, and the eyes visibly jumped 40pt (caught in a
 * frame-by-frame screen capture, 2026-12-05). The closed pill is drawn in the middle; while closed or
 * captioned the window lets clicks through (window.ts), so the transparent sides never block the menu bar.
 */
/** Main's guard: the tall paused card only while a task is really paused; any other time the page gets the open panel. */
export const grantedMode = (requested: NotchMode, taskPaused: boolean): NotchMode => (requested === "paused" && !taskPaused ? "open" : requested);

export function notchBounds(display: DisplayInfo, platform: NodeJS.Platform, mode: NotchMode = "closed"): Rectangle {
  const { bounds } = display;
  const height =
    mode === "paused"
      ? PAUSED_SIZE.height
      : mode === "open"
        ? OPEN_SIZE.height
      : mode === "caption"
        ? CAPTION_SIZE.height
        : hasNotch(display, platform)
          ? display.workArea.y - bounds.y
          : PILL_HEIGHT_NO_NOTCH;
  return {
    x: bounds.x + Math.round((bounds.width - OPEN_SIZE.width) / 2),
    y: bounds.y,
    width: OPEN_SIZE.width,
    height,
  };
}
