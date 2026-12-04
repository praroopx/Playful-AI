import { describe, expect, test } from "bun:test";
import { ARC, BOTTOM_RADIUS, TOP_FLARE, notchPath } from "./notch-path";

describe("notchPath", () => {
  const d = notchPath(260, 33);

  test("uses the real notch's proportions: a 6pt top curve and 9pt bottom corners", () => {
    expect(TOP_FLARE).toBe(6);
    expect(BOTTOM_RADIUS).toBe(9);
  });

  test("starts and ends flush with the top-left and top-right screen corners", () => {
    expect(d.startsWith("M0 0")).toBe(true);
    expect(d).toContain("Q254 0 260 0");
    expect(d.endsWith("Z")).toBe(true);
  });

  test("curves in from the screen edge, then runs straight down the side", () => {
    expect(d).toContain("Q6 0 6 6");
    expect(d).toContain("L6 24");
  });

  test("rounds the bottom corners with circular arcs (cubic curves), like the hardware", () => {
    expect(ARC).toBeCloseTo(0.5523, 4); // the standard cubic approximation of a quarter circle
    expect(d).toContain("C6 28.97 10.03 33 15 33");
    expect(d).toContain("L245 33");
    expect(d).toContain("C249.97 33 254 28.97 254 24");
  });

  test("is mirror-symmetric", () => {
    const xs = [...d.matchAll(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
    expect(Math.min(...xs) + Math.max(...xs)).toBe(260);
  });

  test("never curves past its top flare on a very short pill", () => {
    expect(notchPath(260, 12)).toContain("L6 6");
    expect(notchPath(260, 12)).toContain("12 12");
  });
});

describe("notchPath offset", () => {
  test("an x offset shifts the whole outline, so the closed pill can sit centred in the open window", () => {
    const shifted = notchPath(260, 33, 70);
    expect(shifted.startsWith("M70 0")).toBe(true);
    expect(shifted).toContain("Q324 0 330 0");
  });

  test("closed and open outlines use the same commands, so CSS can morph one into the other", () => {
    const commands = (d: string) => d.replace(/[-\d.\s]+/g, "");
    expect(commands(notchPath(260, 33, 70))).toBe(commands(notchPath(400, 156)));
  });
});
