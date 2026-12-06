import { describe, expect, test } from "bun:test";
import { CAPTION_SIZE, OPEN_SIZE, PAUSED_SIZE, PILL_WIDTH, grantedMode, hasNotch, notchBounds, type DisplayInfo } from "./notch-layout";

// Measured on the user's MacBook Air (Mac14,2): 1470x956 points, a 33pt menu bar.
const notchedMac: DisplayInfo = {
  bounds: { x: 0, y: 0, width: 1470, height: 956 },
  workArea: { x: 0, y: 33, width: 1470, height: 858 },
  internal: true,
};
const externalMonitor: DisplayInfo = {
  bounds: { x: 1470, y: 0, width: 2560, height: 1440 },
  workArea: { x: 1470, y: 25, width: 2560, height: 1415 },
  internal: false,
};
const windowsLaptop: DisplayInfo = {
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1032 },
  internal: true,
};

describe("hasNotch", () => {
  test("a built-in Mac display with a tall menu bar has a notch", () => {
    expect(hasNotch(notchedMac, "darwin")).toBe(true);
  });

  test("an external display has no notch", () => {
    expect(hasNotch(externalMonitor, "darwin")).toBe(false);
  });

  test("Windows never has a notch", () => {
    expect(hasNotch({ ...windowsLaptop, workArea: { ...windowsLaptop.workArea, y: 40 } }, "win32")).toBe(false);
  });
});

describe("notchBounds", () => {
  test("closed, the window is centred on the notch, as wide as the panel and exactly as tall as the menu bar (the pill is drawn in its middle)", () => {
    expect(notchBounds(notchedMac, "darwin")).toEqual({
      x: Math.round((1470 - OPEN_SIZE.width) / 2),
      y: 0,
      width: OPEN_SIZE.width,
      height: 33,
    });
    expect(PILL_WIDTH).toBeLessThan(OPEN_SIZE.width);
  });

  test("the window never moves sideways or changes width between modes, so nothing in it can jump (found by frame capture)", () => {
    const modes = (["closed", "caption", "open"] as const).map((m) => notchBounds(notchedMac, "darwin", m));
    expect(new Set(modes.map((b) => `${b.x}/${b.width}`)).size).toBe(1);
  });

  test("on a display without a notch the pill is 32px tall at the top centre", () => {
    expect(notchBounds(windowsLaptop, "win32")).toEqual({
      x: Math.round((1920 - OPEN_SIZE.width) / 2),
      y: 0,
      width: OPEN_SIZE.width,
      height: 32,
    });
  });

  test("a display to the right of the main one centres within its own bounds", () => {
    expect(notchBounds(externalMonitor, "darwin").x).toBe(1470 + Math.round((2560 - OPEN_SIZE.width) / 2));
  });
});

describe("notchBounds when open", () => {
  test("the open window keeps the pill's centre and grows down from the top edge", () => {
    const closed = notchBounds(notchedMac, "darwin");
    const open = notchBounds(notchedMac, "darwin", "open");
    expect(open).toEqual({ x: Math.round((1470 - OPEN_SIZE.width) / 2), y: 0, ...OPEN_SIZE });
    expect(open.x + open.width / 2).toBe(closed.x + closed.width / 2);
  });

  test("the caption window grows down from the same centre, shorter than the panel", () => {
    const closed = notchBounds(notchedMac, "darwin");
    const caption = notchBounds(notchedMac, "darwin", "caption");
    expect(caption).toEqual({ x: Math.round((1470 - CAPTION_SIZE.width) / 2), y: 0, ...CAPTION_SIZE });
    expect(caption.x + caption.width / 2).toBe(closed.x + closed.width / 2);
    expect(caption.height).toBeLessThan(OPEN_SIZE.height);
  });

  test("the open window is compact: a small task box and its one line (the user asked for smaller, 2026-12-05)", () => {
    expect(OPEN_SIZE).toEqual({ width: 340, height: 106 });
    expect(CAPTION_SIZE).toEqual({ width: 340, height: 84 }); // the bare box is drawn at the caption's height
  });
});

describe("the paused card's window (P4)", () => {
  test("same width and centre, taller than the panel", () => {
    const closed = notchBounds(notchedMac, "darwin");
    const paused = notchBounds(notchedMac, "darwin", "paused");
    expect(paused).toEqual({ x: Math.round((1470 - PAUSED_SIZE.width) / 2), y: 0, ...PAUSED_SIZE });
    expect(paused.x + paused.width / 2).toBe(closed.x + closed.width / 2);
    expect(PAUSED_SIZE.height).toBeGreaterThan(OPEN_SIZE.height);
  });

  test("main grants the paused size only while a task is paused; any other request passes unchanged", () => {
    expect(grantedMode("paused", true)).toBe("paused");
    expect(grantedMode("paused", false)).toBe("open");
    for (const mode of ["closed", "caption", "open"] as const) {
      expect(grantedMode(mode, false)).toBe(mode);
      expect(grantedMode(mode, true)).toBe(mode);
    }
  });
});
