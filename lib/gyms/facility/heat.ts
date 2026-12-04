import type { Floor, Machine } from "./sample";

/*
 * The usage heat: its colours, how opaque it is at each density, and
 * the density field itself. Ported from the web app's Equipment module
 * (theme.js and FacilityGL.js heatPlane) so the marketing page's heat
 * reads exactly like the product's.
 */

// Least used -> most used. Interpolated in OKLab so the colours between stay clean.
export const RAMP = ["#3498D6", "#F6D64C", "#E5403C"];

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linearToSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const hexToOklab = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => srgbToLinear(parseInt(hex.slice(i, i + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};
const oklabToRgb = ([L, a, b]: number[]) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => Math.min(1, Math.max(0, linearToSrgb(c))));
};
const LAB = RAMP.map(hexToOklab);

/** The ramp at t (0..1), as [r, g, b] in 0..1. */
export const heatRgb = (t: number) => {
  const x = Math.min(1, Math.max(0, t)) * (LAB.length - 1);
  const i = Math.min(LAB.length - 2, Math.floor(x));
  const f = x - i;
  return oklabToRgb(LAB[i].map((v, k) => v + (LAB[i + 1][k] - v) * f));
};
export const heatCss = (t: number) =>
  `rgb(${heatRgb(t)
    .map((c) => Math.round(c * 255))
    .join(",")})`;

/** How opaque the heat is at each density (0..1, evenly spaced). Eases in from nothing. */
export const HEAT_ALPHA = [0, 0.033, 0.21, 0.439, 0.62, 0.68, 0.74, 0.77, 0.8, 0.82, 0.84, 0.85, 0.86, 0.87, 0.88, 0.89, 0.9];
export const heatAlpha = (t: number) => {
  const k = Math.min(1, Math.max(0, t)) * (HEAT_ALPHA.length - 1);
  const j = Math.min(HEAT_ALPHA.length - 2, Math.floor(k));
  return HEAT_ALPHA[j] + (HEAT_ALPHA[j + 1] - HEAT_ALPHA[j]) * (k - j);
};

/** The ramp with its opacity, as RGBA bytes `n` wide: what the heat shader looks density up in. */
export function rampBytes(n = 256) {
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const [r, g, b] = heatRgb(t);
    out[i * 4] = r * 255;
    out[i * 4 + 1] = g * 255;
    out[i * 4 + 2] = b * 255;
    out[i * 4 + 3] = heatAlpha(t) * 255;
  }
  return out;
}

/** Three box blurs each way, in place: close to a Gaussian. Outside the field counts as nothing. */
function blurField(a: Float32Array, W: number, H: number, r: number, passes = 3) {
  const b = new Float32Array(W * H);
  const d = 2 * r + 1;
  for (let p = 0; p < passes; p++) {
    for (let yy = 0; yy < H; yy++) {
      const row = yy * W;
      let s = 0;
      for (let x = 0; x <= r && x < W; x++) s += a[row + x];
      for (let x = 0; x < W; x++) {
        b[row + x] = s / d;
        if (x - r >= 0) s -= a[row + x - r];
        if (x + r + 1 < W) s += a[row + x + r + 1];
      }
    }
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let yy = 0; yy <= r && yy < H; yy++) s += b[yy * W + x];
      for (let yy = 0; yy < H; yy++) {
        a[yy * W + x] = s / d;
        if (yy - r >= 0) s -= b[(yy - r) * W + x];
        if (yy + r + 1 < H) s += b[(yy + r + 1) * W + x];
      }
    }
  }
  return a;
}

export type Density = { data: Float32Array; W: number; H: number; w: number; h: number };

/**
 * One floor's usage as a density field (0..1), `px` samples a metre:
 * a soft bell under each machine, summed, blurred as a whole, trimmed
 * to the floor's outline. Rows run top-down, as on the plan.
 */
export function floorDensity(floor: Floor, machines: Machine[], px = 14): Density {
  const w = Math.max(...floor.outline.map((p) => p[0]));
  const h = Math.max(...floor.outline.map((p) => p[1]));
  const canvas = document.createElement("canvas");
  const W = (canvas.width = Math.ceil(w * px));
  const H = (canvas.height = Math.ceil(h * px));
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  machines.forEach((m) => {
    const u = m.heat;
    const r = (1.0 + 0.6 * u) * 2.0 * px;
    const a = 0.25 + 0.55 * u;
    const g = ctx.createRadialGradient(m.x * px, m.y * px, 0, m.x * px, m.y * px, r);
    g.addColorStop(0, `rgba(0,0,0,${a})`);
    g.addColorStop(0.3, `rgba(0,0,0,${a * 0.8})`);
    g.addColorStop(0.6, `rgba(0,0,0,${a * 0.38})`);
    g.addColorStop(0.85, `rgba(0,0,0,${a * 0.1})`);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(m.x * px - r, m.y * px - r, r * 2, r * 2);
  });
  const drawn = ctx.getImageData(0, 0, W, H).data;
  const field = new Float32Array(W * H);
  for (let i = 0; i < field.length; i++) field[i] = drawn[i * 4 + 3] / 255;
  blurField(field, W, H, Math.round(0.5 * px));

  ctx.clearRect(0, 0, W, H);
  ctx.beginPath();
  floor.outline.forEach(([x, y], i) => (i ? ctx.lineTo(x * px, y * px) : ctx.moveTo(x * px, y * px)));
  ctx.closePath();
  ctx.fillStyle = "#000";
  ctx.fill();
  const mask = ctx.getImageData(0, 0, W, H).data;
  for (let i = 0; i < field.length; i++) field[i] *= mask[i * 4 + 3] / 255;
  return { data: field, W, H, w, h };
}
