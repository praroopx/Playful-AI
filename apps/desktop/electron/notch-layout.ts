import type { NotchMode } from "@desktop-agent/shared";
import type { Display, Rectangle } from "electron";

/** Pure maths for where the notch window sits. No `electron` runtime import, so it is unit-tested. */

export type DisplayInfo = Pick<Display, "bounds" | "workArea" | "internal">;
export type { NotchMode };

/** The notch plus an ear on each side: eyes on the left, the status dot on the right. */
export const PILL_WIDTH = 260;
const PILL_HEIGHT_NO_NOTCH = 32;
/** The open panel: short, just room for the greeting, the task box and one line under it. */
export const OPEN_SIZE = { width: 400, height: 156 } as const;
/** The voice caption: the pill grown down by two lines of text, as wide as the panel. */
export const CAPTION_SIZE = { width: 400, height: 92 } as const;

/** Electron has no notch API; notched Macs report a built-in display with a menu bar of 30pt or more. */
export function hasNotch(display: DisplayInfo, platform: NodeJS.Platform): boolean {
  const menuBarHeight = display.workArea.y - display.bounds.y;
  return platform === "darwin" && display.internal && menuBarHeight >= 30;
}

export function notchBounds(display: DisplayInfo, platform: NodeJS.Platform, mode: NotchMode = "closed"): Rectangle {
  const { bounds } = display;
  const size =
    mode === "open"
      ? OPEN_SIZE
      : mode === "caption"
        ? CAPTION_SIZE
        : {
          width: PILL_WIDTH,
          height: hasNotch(display, platform) ? display.workArea.y - bounds.y : PILL_HEIGHT_NO_NOTCH,
        };
  return {
    x: bounds.x + Math.round((bounds.width - size.width) / 2),
    y: bounds.y,
    width: size.width,
    height: size.height,
  };
}
