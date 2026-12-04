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

export function notchPath(width: number, height: number): string {
  const t = TOP_FLARE;
  const b = Math.min(BOTTOM_RADIUS, height - t); // a short pill never curves past its flare
  const k = b * ARC;
  const w = width;
  const h = height;
  return [
    "M0 0",
    `Q${t} 0 ${t} ${t}`, // left: the screen's rounded corner meeting the notch
    `L${t} ${h - b}`,
    `C${t} ${n(h - b + k)} ${n(t + b - k)} ${h} ${t + b} ${h}`, // bottom-left corner
    `L${w - t - b} ${h}`,
    `C${n(w - t - b + k)} ${h} ${w - t} ${n(h - b + k)} ${w - t} ${h - b}`, // bottom-right corner
    `L${w - t} ${t}`,
    `Q${w - t} 0 ${w} 0`, // right: the screen's rounded corner meeting the notch
    "Z",
  ].join(" ");
}
