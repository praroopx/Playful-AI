/**
 * The MacBook notch outline as an SVG path, so the pill reads as the notch itself, slightly wider.
 * Proportions measured from a photo of the real notch: flat top flush with the screen edge, a
 * concave curve where the screen's corner meets it (about 16% of the notch height), straight sides,
 * and bottom corners close to circular arcs (about 24% of the height).
 */
export const TOP_FLARE = 6;
export const BOTTOM_RADIUS = 9;
/** Control-point distance that makes a cubic Bezier match a quarter circle. */
export const ARC = 0.5523;

const n = (value: number) => +value.toFixed(2);

/** `x` shifts the outline right, so the closed pill can be drawn centred inside the wider open window. */
export function notchPath(width: number, height: number, x = 0): string {
  const t = TOP_FLARE;
  const b = Math.min(BOTTOM_RADIUS, height - t); // a short pill never curves past its flare
  const k = b * ARC;
  const w = width;
  const h = height;
  const X = (v: number) => n(x + v);
  return [
    `M${X(0)} 0`,
    `Q${X(t)} 0 ${X(t)} ${t}`, // left: the screen's rounded corner meeting the notch
    `L${X(t)} ${h - b}`,
    `C${X(t)} ${n(h - b + k)} ${X(t + b - k)} ${h} ${X(t + b)} ${h}`, // bottom-left corner
    `L${X(w - t - b)} ${h}`,
    `C${X(w - t - b + k)} ${h} ${X(w - t)} ${n(h - b + k)} ${X(w - t)} ${h - b}`, // bottom-right corner
    `L${X(w - t)} ${t}`,
    `Q${X(w - t)} 0 ${X(w)} 0`, // right: the screen's rounded corner meeting the notch
    "Z",
  ].join(" ");
}
