"use client";

import { useId } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { darken } from "@/lib/content/orgs";
import {
  TAG_ASPECT,
  TAG_BUTTON,
  TAG_FACE_PATH,
  TAG_PATH,
  TAG_VB_H,
  TAG_VB_W,
  normalizeHex,
  readableOn,
} from "@/lib/gyms/tag";

const STOP_TRANSITION: React.CSSProperties = {
  transition: "stop-color 900ms cubic-bezier(0.22, 1, 0.36, 1)",
};

export type TagDesign = {
  /** Gradient start — the gym's primary brand color. */
  primary: string;
  /** Gradient end. Defaults to a darkened primary when absent. */
  secondary?: string | null;
  /** Absolute or same-origin URL of the gym's logo. */
  logoUrl?: string | null;
  /**
   * How to treat the logo against the tag's face. "white" is the tag's
   * own look: the logo as a single light mark, the way one is printed
   * on the physical tag. It only suits a logo whose shape survives being
   * flattened; "original" keeps its colors.
   */
  logoTreatment?: "original" | "white" | "dark";
  /** Leave out the Redprint mark at the foot, when the logo already is it. */
  hideMark?: boolean;
};

/**
 * A Redprint tag, rendered live from a brand color pair and a logo.
 *
 * The object itself is drawn in SVG: the dark case, the face in the
 * gym's colors set into it, the button near the top. The logo and the
 * Redprint mark are laid over the face in HTML, sized in `em` against a
 * font-size of `width / 100`, so a single `width` prop scales the whole
 * tag without a transform.
 */
export function RedprintTag({
  design,
  width = 320,
  glow = false,
  className,
  onLogoError,
}: {
  design: TagDesign;
  width?: number;
  /** Soft colored halo behind the tag — used in the hero. */
  glow?: boolean;
  className?: string;
  /**
   * Fired when the logo fails to load — third-party logos are often
   * hotlink-protected. Callers fall back to the placeholder.
   */
  onLogoError?: () => void;
}) {
  const id = useId();

  const primary = normalizeHex(design.primary) ?? "#d83a3a";
  const secondary = normalizeHex(design.secondary ?? "") ?? darken(primary, 34);
  // Contrast is judged against the gradient's midpoint, where the logo sits.
  const tone = readableOn(mix(primary, secondary, 0.5));
  // A warm white rather than a pure one, as on the printed tag.
  const ink = tone === "dark" ? "#14110f" : "#fff7f0";

  const height = width / TAG_ASPECT;
  const treatment = design.logoTreatment ?? "original";
  const logoFilter =
    treatment === "white"
      ? "brightness(0) invert(1) sepia(0.3)"
      : treatment === "dark"
        ? "brightness(0)"
        : undefined;
  const { cx, cy, r } = TAG_BUTTON;

  return (
    <div
      className={className}
      style={{
        position: "relative",
        width,
        height,
        // Drives every `em` below.
        fontSize: width / 100,
      }}
    >
      {glow && (
        <div
          aria-hidden
          style={{
            position: "absolute",
            inset: "-14%",
            background: `linear-gradient(135deg, ${primary}, ${secondary})`,
            filter: "blur(56px)",
            opacity: 0.5,
            borderRadius: "50%",
          }}
        />
      )}

      <svg
        viewBox={`0 0 ${TAG_VB_W} ${TAG_VB_H}`}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          overflow: "visible",
          // The tag is a physical object, so it casts a shadow.
          // drop-shadow follows the hexagon rather than its bounding box.
          filter: "drop-shadow(0 0.05em 0.08em rgba(0,0,0,0.34))",
          fontSize: width,
        }}
        aria-hidden
      >
        <defs>
          <linearGradient id={`${id}-face`} x1="0" y1="0" x2="1" y2="1">
            {/* stop-color transitions so a brand change crossfades
                rather than snapping — the same easing the site uses
                for its org-tinted background. */}
            <stop offset="0%" stopColor={primary} style={STOP_TRANSITION} />
            <stop offset="100%" stopColor={secondary} style={STOP_TRANSITION} />
          </linearGradient>
          <linearGradient id={`${id}-case`} x1="0" y1="0" x2="0.35" y2="1">
            <stop offset="0%" stopColor="#585b63" />
            <stop offset="100%" stopColor="#26272b" />
          </linearGradient>
          {/* Light falling from the upper left across a matte face. */}
          <linearGradient id={`${id}-sheen`} x1="0" y1="0" x2="0.8" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.2" />
            <stop offset="55%" stopColor="#ffffff" stopOpacity="0" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.1" />
          </linearGradient>
          <radialGradient id={`${id}-button`} cx="0.36" cy="0.28" r="0.85">
            <stop offset="0%" stopColor="#5c5d63" />
            <stop offset="38%" stopColor="#1c1c1f" />
            <stop offset="100%" stopColor="#050506" />
          </radialGradient>
          <filter id={`${id}-soft`} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="9" />
          </filter>
          <filter id={`${id}-glint`} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="2.5" />
          </filter>
        </defs>

        {/* The case, with a hairline of light along its rim. */}
        <path d={TAG_PATH} fill={`url(#${id}-case)`} />
        <path d={TAG_PATH} fill="none" stroke="#ffffff" strokeOpacity="0.14" strokeWidth="4" />

        {/* The face, set into the case. */}
        <path d={TAG_FACE_PATH} fill={`url(#${id}-face)`} />
        <path d={TAG_FACE_PATH} fill={`url(#${id}-sheen)`} />
        <path d={TAG_FACE_PATH} fill="none" stroke="#000000" strokeOpacity="0.32" strokeWidth="5" />

        {/* The button: its shadow on the face, the dome, a glint. */}
        <ellipse cx={cx + 4} cy={cy + 16} rx={r + 4} ry={r} fill="#000000" fillOpacity="0.4" filter={`url(#${id}-soft)`} />
        <circle cx={cx} cy={cy} r={r} fill={`url(#${id}-button)`} />
        <circle cx={cx} cy={cy} r={r - 1.5} fill="none" stroke="#ffffff" strokeOpacity="0.1" strokeWidth="3" />
        <ellipse
          cx={cx - 17}
          cy={cy - 22}
          rx={21}
          ry={10}
          fill="#ffffff"
          fillOpacity="0.6"
          transform={`rotate(-22 ${cx - 17} ${cy - 22})`}
          filter={`url(#${id}-glint)`}
        />
      </svg>

      {/* On the face: the logo at its middle, the Redprint mark at its foot. */}
      <div style={{ position: "absolute", inset: 0, color: ink }}>
        {design.logoUrl ? (
          <div
            style={{
              position: "absolute",
              top: "53%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              width: "52em",
              height: "42em",
            }}
          >
            {/* Outgoing and incoming logos overlap and crossfade, so a
                brand change never flashes an empty tag. */}
            <AnimatePresence initial={false}>
              <motion.img
                key={design.logoUrl}
                src={design.logoUrl}
                alt=""
                draggable={false}
                onError={onLogoError}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  objectFit: "contain",
                  filter: logoFilter,
                }}
              />
            </AnimatePresence>
          </div>
        ) : (
          /* Placeholder outline. Drawn as an SVG rect rather than a CSS
             dashed border so the dash length, gap, stroke weight, and
             corner radius are explicit — CSS `dashed` picks its own
             (short) dash length and can't be tuned. The viewBox is in
             the same em units as the box, so it scales with the tag. */
          <div
            style={{
              position: "absolute",
              top: "53%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              width: "52em",
              height: "32em",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              textAlign: "center",
            }}
          >
            <svg
              viewBox="0 0 52 32"
              aria-hidden
              style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
            >
              <rect
                x="0.3"
                y="0.3"
                width="51.4"
                height="31.4"
                rx="4"
                fill="none"
                stroke={tone === "dark" ? "rgba(18,16,15,0.42)" : "rgba(255,255,255,0.5)"}
                strokeWidth="0.5"
                strokeDasharray="3 1.8"
              />
            </svg>
            <span
              style={{
                position: "relative",
                fontSize: "7em",
                lineHeight: 1.15,
                fontStyle: "italic",
                fontWeight: 500,
                opacity: 0.62,
                padding: "0 0.6em",
              }}
            >
              Your gym logo
            </span>
          </div>
        )}

        {!design.hideMark && (
          <div
            role="img"
            aria-label="Redprint"
            style={{
              position: "absolute",
              top: "83%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              width: "9.5em",
              height: "9.5em",
              backgroundColor: "currentColor",
              WebkitMaskImage: "url(/logos/redprint-emblem.png)",
              WebkitMaskSize: "contain",
              WebkitMaskRepeat: "no-repeat",
              WebkitMaskPosition: "center",
              maskImage: "url(/logos/redprint-emblem.png)",
              maskSize: "contain",
              maskRepeat: "no-repeat",
              maskPosition: "center",
            }}
          />
        )}
      </div>
    </div>
  );
}

/** Linear blend of two hex colors, `t` = 0 -> a, 1 -> b. */
function mix(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (shift: number) => {
    const ca = (pa >> shift) & 0xff;
    const cb = (pb >> shift) & 0xff;
    return Math.round(ca + (cb - ca) * t);
  };
  const to2 = (n: number) => n.toString(16).padStart(2, "0");
  return `#${to2(ch(16))}${to2(ch(8))}${to2(ch(0))}`;
}
