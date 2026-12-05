/**
 * Geometry + color math for the Redprint tag.
 *
 * The tag is a hexagon standing on a point (a vertex at the top and the
 * bottom, flat sides left and right) with generously rounded corners: a
 * dark case, and inside it a face in the gym's brand colors carrying a
 * button near the top, the gym's logo, and the Redprint mark at the
 * foot. A regular hexagon stood this way is sqrt(3) / 2 as wide as it
 * is tall.
 *
 * (The tag art in /public/tags, used by the home page's scroll
 * sequence, is the earlier flat-topped design.)
 */

/** Tag viewBox. 866 x 1000 keeps the sqrt(3)/2 hexagon aspect. */
export const TAG_VB_W = 866;
export const TAG_VB_H = 1000;
/** width / height. */
export const TAG_ASPECT = TAG_VB_W / TAG_VB_H;

type Pt = [number, number];

const HEX_POINTS: Pt[] = [
  [433, 0],
  [866, 250],
  [866, 750],
  [433, 1000],
  [0, 750],
  [0, 250],
];
/** How much of the tag the face takes; the rest, all round, is the case's rim. */
const FACE_SCALE = 0.955;
/** Corner rounding, in viewBox units. */
const CASE_R = 128;
const FACE_R = 118;

/** Where the button sits on the face, in viewBox units. */
export const TAG_BUTTON = { cx: 433, cy: 152, r: 58 };

/**
 * Build an SVG path for a closed polygon with rounded corners.
 *
 * For each vertex we walk `r` back along both adjacent edges and join
 * those two points with a quadratic curve whose control point is the
 * original (sharp) vertex. `r` is clamped per-corner to half of the
 * shorter adjacent edge so tight corners degrade gracefully instead of
 * turning inside out.
 */
export function roundedPolygonPath(points: Pt[], r: number): string {
  const n = points.length;
  const parts: string[] = [];

  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];

    const toPrev = norm(sub(prev, curr));
    const toNext = norm(sub(next, curr));
    const lenPrev = dist(prev, curr);
    const lenNext = dist(next, curr);
    const rr = Math.min(r, lenPrev / 2, lenNext / 2);

    const p1 = add(curr, scale(toPrev, rr));
    const p2 = add(curr, scale(toNext, rr));

    parts.push(i === 0 ? `M ${fmt(p1)}` : `L ${fmt(p1)}`);
    parts.push(`Q ${fmt(curr)} ${fmt(p2)}`);
  }

  parts.push("Z");
  return parts.join(" ");
}

const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];
const scale = (a: Pt, k: number): Pt => [a[0] * k, a[1] * k];
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const norm = (a: Pt): Pt => {
  const l = Math.hypot(a[0], a[1]) || 1;
  return [a[0] / l, a[1] / l];
};
const fmt = (p: Pt) => `${round(p[0])} ${round(p[1])}`;
const round = (n: number) => Math.round(n * 100) / 100;

/** The tag's silhouette (its case), precomputed — the shape never changes. */
export const TAG_PATH = roundedPolygonPath(HEX_POINTS, CASE_R);
/** The face: the same hexagon, drawn in from the case all round. */
export const TAG_FACE_PATH = roundedPolygonPath(
  HEX_POINTS.map(([x, y]): Pt => [TAG_VB_W / 2 + (x - TAG_VB_W / 2) * FACE_SCALE, TAG_VB_H / 2 + (y - TAG_VB_H / 2) * FACE_SCALE]),
  FACE_R,
);

/* ------------------------------------------------------------------ */
/* Color helpers                                                       */
/* ------------------------------------------------------------------ */

/** Expand #abc -> #aabbcc and validate. Returns null when unparseable. */
export function normalizeHex(input: string | null | undefined): string | null {
  if (!input) return null;
  const h = input.trim().replace(/^#/, "");
  const expanded =
    h.length === 3
      ? h
          .split("")
          .map((c) => c + c)
          .join("")
      : h;
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) return null;
  return `#${expanded.toLowerCase()}`;
}

/** WCAG relative luminance, 0 (black) -> 1 (white). */
export function luminance(hex: string): number {
  const h = normalizeHex(hex) ?? "#000000";
  const chan = (i: number) => {
    const c = parseInt(h.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * chan(0) + 0.7152 * chan(1) + 0.0722 * chan(2);
}

/**
 * Foreground color that stays legible on `hex`. The 0.42 threshold sits
 * a little above the usual 0.5 midpoint because the tag's gradient
 * darkens toward its lower-right, so mid-tone brand colors still carry
 * a light logo and mark comfortably.
 */
export function readableOn(hex: string): "light" | "dark" {
  return luminance(hex) > 0.42 ? "dark" : "light";
}
