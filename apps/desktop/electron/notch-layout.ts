import type { Display, Rectangle } from "electron";

/** Pure maths for where the notch pill sits. No `electron` runtime import, so it is unit-tested. */

export type DisplayInfo = Pick<Display, "bounds" | "workArea" | "internal">;

/** The notch plus an ear on each side: eyes on the left, the status dot on the right. */
export const PILL_WIDTH = 260;
const PILL_HEIGHT_NO_NOTCH = 32;

/** Electron has no notch API; notched Macs report a built-in display with a menu bar of 30pt or more. */
export function hasNotch(display: DisplayInfo, platform: NodeJS.Platform): boolean {
  const menuBarHeight = display.workArea.y - display.bounds.y;
  return platform === "darwin" && display.internal && menuBarHeight >= 30;
}

export function notchBounds(display: DisplayInfo, platform: NodeJS.Platform): Rectangle {
  const { bounds } = display;
  return {
    x: bounds.x + Math.round((bounds.width - PILL_WIDTH) / 2),
    y: bounds.y,
    width: PILL_WIDTH,
    height: hasNotch(display, platform) ? display.workArea.y - bounds.y : PILL_HEIGHT_NO_NOTCH,
  };
}
