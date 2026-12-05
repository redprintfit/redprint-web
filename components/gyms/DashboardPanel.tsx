"use client";

import { useEffect, useMemo, useState } from "react";
import { Hammer, Moon, Settings, Trophy, Wrench } from "lucide-react";
import { darken, lighten, type Org } from "@/lib/content/orgs";
import { RADAR_AXES, dashboardFor, mixDash, type DashData } from "@/lib/gyms/dashboardSample";
import { luminance } from "@/lib/gyms/tag";
import { useTheme } from "@/lib/useTheme";

/**
 * A facsimile of the Redprint gym analytics dashboard, drawn in markup
 * rather than shipped as screenshots — it stays sharp at any DPI,
 * re-tints to whichever org is on screen, and follows the site theme.
 *
 * Laid out at a canonical 560x400 and scaled with a single transform,
 * the same trick `PhoneFrame` uses, so every fixed pixel value inside
 * stays proportional at any rendered width. The third row is allowed
 * to run off the bottom, the way a real window crops.
 *
 * When the org changes the figures don't swap, they travel: every
 * number counts to its new value, every bar, donut slice and chart
 * line moves to its new shape, and labels fade through. Colours glide
 * on their own (the `[data-dash] *` rule in globals.css).
 */

const DESIGN_W = 560;
const DESIGN_H = 400;
/** width / height — used by the hero to lay the cluster out. */
export const DASHBOARD_ASPECT = DESIGN_W / DESIGN_H;

export type DashboardVariant = "overview" | "messages" | "maintenance";

/** How long the figures take to travel from one org's to the next. */
const TRAVEL_MS = 1100;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/**
 * The org's sample figures, tweened from whatever was on screen when
 * the org changed. `fade` is the opacity for text that changes: it
 * dips to nothing at the half-way point, where labels swap.
 */
function useDashboard(org: Org): { data: DashData; fade: number } {
  const target = useMemo(() => dashboardFor(org), [org]);
  const [frame, setFrame] = useState({ from: target, to: target, k: 1 });

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    let t0 = 0;
    const tick = (now: number) => {
      if (!t0) t0 = now;
      const k = reduced ? 1 : Math.min(1, (now - t0) / TRAVEL_MS);
      setFrame((f) => {
        // A new org: set off from exactly what is showing, mid-travel or not.
        if (f.to !== target) return { from: mixDash(f.from, f.to, ease(f.k)), to: target, k };
        if (f.from === f.to || f.k === k) return f;
        return { ...f, k };
      });
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);

  const k = ease(frame.k);
  return {
    data: mixDash(frame.from, frame.to, k),
    fade: frame.from === frame.to ? 1 : Math.abs(1 - 2 * k),
  };
}

/**
 * The colour for the second series (comparison bars, last month's
 * line). The org's own second brand colour when it stands apart from
 * the first; otherwise an ink drawn from the first, since two near
 * shades of one hue can't be told apart at this size.
 */
function secondColour(accent: string, brand: string | null, isDark: boolean) {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  if (brand) {
    const [a, b] = [rgb(accent), rgb(brand)];
    const apart = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    // A deep navy vanishes on the dark card; lift it there.
    if (apart > 110) return isDark && luminance(brand) < 0.08 ? lighten(brand, 38) : brand;
  }
  return isDark ? lighten(accent, 58) : darken(accent, 62);
}
const inkOn = (hex: string) => (luminance(hex) > 0.45 ? "#1b1614" : "#ffffff");

export function DashboardPanel({
  org,
  variant = "overview",
  width = 560,
  className,
}: {
  org: Org;
  variant?: DashboardVariant;
  width?: number;
  className?: string;
}) {
  const isDark = useTheme() === "dark";
  const { data, fade } = useDashboard(org);
  const scale = width / DESIGN_W;
  const accent = org.primaryColor;

  const t: Tone = {
    accent,
    second: secondColour(accent, data.secondary, isDark),
    isDark,
    // Main surface is a tint of the org color: blush in light, ink in dark.
    page: isDark ? darken(accent, 86) : lighten(accent, 90),
    card: isDark ? "#000000" : "#ffffff",
    cardBorder: isDark ? "rgba(255,255,255,0.1)" : "rgba(23,18,15,0.05)",
    fg: isDark ? "#f6f2f0" : "#1f1a1c",
    muted: isDark ? "rgba(246,242,240,0.55)" : "rgba(43,36,38,0.55)",
    track: isDark ? "rgba(255,255,255,0.08)" : "#efeeee",
    pillBorder: isDark ? "rgba(255,255,255,0.14)" : "rgba(43,36,38,0.14)",
  };

  return (
    <div
      className={className}
      style={{ width, height: width / DASHBOARD_ASPECT }}
      aria-hidden
      data-dash
    >
      <div
        className="origin-top-left overflow-hidden"
        style={{
          width: DESIGN_W,
          height: DESIGN_H,
          transform: `scale(${scale})`,
          borderRadius: 14,
          background: t.page,
          // A hairline round the whole window, so its edge holds against
          // the page behind it: white on dark, black on light, kept faint.
          border: `1px solid ${isDark ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.12)"}`,
          boxShadow: isDark
            ? "0 30px 70px -30px rgba(0,0,0,0.9)"
            : "0 30px 70px -30px rgba(23,18,15,0.35)",
          display: "flex",
        }}
      >
        <Sidebar t={t} active={RAIL_ITEM[variant]} />
        <div style={{ flex: 1, minWidth: 0, padding: "9px 10px 0 8px" }}>
          <Header org={org} name={data.fullName} fade={fade} t={t} />
          {variant === "overview" && <Overview data={data} fade={fade} t={t} />}
          {variant === "messages" && <Messages t={t} />}
          {variant === "maintenance" && <Maintenance t={t} />}
        </div>
      </div>
    </div>
  );
}

type Tone = {
  accent: string;
  /** The second series' colour: see `secondColour`. */
  second: string;
  isDark: boolean;
  page: string;
  card: string;
  cardBorder: string;
  fg: string;
  muted: string;
  track: string;
  pillBorder: string;
};

/* ---------------------------------------------------------------- */
/* Chrome                                                            */
/* ---------------------------------------------------------------- */

/*
 * The rail's icons, in the order and the style the web app draws them:
 * the org tree and the (active) analytics bars are solid, the rest are
 * outlines. All on a 24-unit grid, in the current text colour.
 */
const OUTLINE = { fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round" } as const;

function OrgTreeIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <rect x="9" y="2.5" width="6" height="6" rx="1.6" />
      <rect x="1.5" y="15.5" width="6" height="6" rx="1.6" />
      <rect x="9" y="15.5" width="6" height="6" rx="1.6" />
      <rect x="16.5" y="15.5" width="6" height="6" rx="1.6" />
      <path d="M12 8.5v7M4.5 15.5V13a1 1 0 0 1 1-1h13a1 1 0 0 1 1 1v2.5" {...OUTLINE} strokeWidth={1.9} />
    </svg>
  );
}

function BarsIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <rect x="7.2" y="4" width="3.8" height="13.2" rx="1.9" />
      <rect x="12.4" y="10.4" width="3.8" height="6.8" rx="1.9" />
      <rect x="17.6" y="7" width="3.8" height="10.2" rx="1.9" />
      <path d="M3.4 3.6v13.9a3 3 0 0 0 3 3h14.8" {...OUTLINE} strokeWidth={1.6} />
    </svg>
  );
}

function MembersIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...OUTLINE}>
      <circle cx="12" cy="7.4" r="3" />
      <path d="M6.6 19.6a5.4 5.4 0 0 1 10.8 0z" />
      <circle cx="4.9" cy="9.6" r="2" />
      <path d="M4 19.6H1.6v-1.4a3.4 3.4 0 0 1 3.9-3.4" />
      <circle cx="19.1" cy="9.6" r="2" />
      <path d="M20 19.6h2.4v-1.4a3.4 3.4 0 0 0-3.9-3.4" />
    </svg>
  );
}

/** Videos: a play shape with an upload arrow in it. */
function VideosIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...OUTLINE}>
      <path d="M7.3 3.3 20.4 10.4a1.8 1.8 0 0 1 0 3.2L7.3 20.7A1.8 1.8 0 0 1 4.6 19.1V4.9a1.8 1.8 0 0 1 2.7-1.6z" />
      <path d="M10.4 13.2V8.6M8.5 10.4l1.9-1.8 1.9 1.8" />
      <path d="M7.6 13.4v1.3a.9.9 0 0 0 .9.9h3.8a.9.9 0 0 0 .9-.9v-1.3" />
    </svg>
  );
}

/** Maintenance: a hammer crossed over a wrench. */
function ToolsIcon({ size }: { size: number }) {
  return (
    <span style={{ position: "relative", width: size, height: size, display: "block" }}>
      <Wrench size={size} strokeWidth={1.7} style={{ position: "absolute", inset: 0 }} />
      <Hammer size={size} strokeWidth={1.7} style={{ position: "absolute", inset: 0, transform: "scaleX(-1)" }} />
    </span>
  );
}

/**
 * Which rail item is lit for each page the window can show: Analytics
 * for the overview, Community (where broadcasts live) for announcements,
 * Equipment for the maintenance queue.
 */
const RAIL_ITEM: Record<DashboardVariant, number> = { overview: 1, messages: 2, maintenance: 5 };

function Sidebar({ t, active }: { t: Tone; active: number }) {
  const SIZE = 12;
  const items: React.ReactNode[] = [
    <OrgTreeIcon key="org" size={SIZE} />,
    <BarsIcon key="bars" size={SIZE} />,
    <MembersIcon key="members" size={SIZE} />,
    <VideosIcon key="videos" size={SIZE} />,
    <Trophy key="trophy" size={SIZE} strokeWidth={1.7} />,
    <ToolsIcon key="tools" size={SIZE} />,
    <Settings key="settings" size={SIZE} strokeWidth={1.7} />,
  ];
  const raised = t.isDark ? "none" : "0 1px 3px rgba(23,18,15,0.05)";
  return (
    <div style={{ width: 26, flexShrink: 0, margin: "7px 0 7px 7px", display: "flex", flexDirection: "column", gap: 5 }}>
      <div
        style={{
          height: 26,
          borderRadius: 8,
          background: t.card,
          border: `1px solid ${t.cardBorder}`,
          boxShadow: raised,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <div
          style={{
            width: 13,
            height: 13,
            backgroundColor: t.fg,
            WebkitMaskImage: "url(/logos/redprint-emblem.png)",
            WebkitMaskSize: "contain",
            WebkitMaskRepeat: "no-repeat",
            maskImage: "url(/logos/redprint-emblem.png)",
            maskSize: "contain",
            maskRepeat: "no-repeat",
          }}
        />
      </div>
      <div
        style={{
          flex: 1,
          borderRadius: 9,
          background: t.card,
          border: `1px solid ${t.cardBorder}`,
          boxShadow: raised,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          padding: "5px 0",
          gap: 4,
        }}
      >
        {items.map((icon, i) => (
          <div
            key={i}
            style={{
              width: 20,
              height: 20,
              borderRadius: 6,
              background: i === active ? `${t.accent}22` : "transparent",
              border: `1px solid ${i === active ? `${t.accent}66` : "transparent"}`,
              color: t.fg,
              opacity: i === active ? 1 : 0.72,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {icon}
          </div>
        ))}
        <div style={{ flex: 1 }} />
        {/* The theme switch at the foot of the rail. */}
        <div
          style={{
            width: 16,
            height: 16,
            borderRadius: 999,
            border: `1px solid ${t.pillBorder}`,
            color: t.fg,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Moon size={8.5} strokeWidth={2} />
        </div>
      </div>
    </div>
  );
}

function Header({ org, name, fade, t }: { org: Org; name: string; fade: number; t: Tone }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 8, height: 22 }}>
      <div
        style={{
          width: 21,
          height: 21,
          borderRadius: 999,
          background: t.accent,
          overflow: "hidden",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={org.logoSrc}
          alt=""
          style={{ width: "70%", height: "70%", objectFit: "contain" }}
        />
      </div>
      <div
        style={{
          fontSize: 13.5,
          fontWeight: 800,
          color: t.fg,
          letterSpacing: "-0.02em",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          minWidth: 0,
          opacity: fade,
        }}
      >
        {name}
      </div>
      <div style={{ flex: 1 }} />
      <Pill t={t} accent="#3b82f6" icon>
        Reporting
      </Pill>
      <Pill t={t}>December 2026 ▾</Pill>
    </div>
  );
}

function Pill({
  children,
  t,
  accent,
  icon,
}: {
  children: React.ReactNode;
  t: Tone;
  accent?: string;
  icon?: boolean;
}) {
  return (
    <div
      style={{
        fontSize: 6.5,
        fontWeight: 600,
        color: accent ?? t.fg,
        background: accent ? `${accent}1f` : t.card,
        border: `1px solid ${accent ? `${accent}66` : t.pillBorder}`,
        borderRadius: 5,
        padding: "3.5px 6px",
        whiteSpace: "nowrap",
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        gap: 3,
      }}
    >
      {icon && (
        <svg width={6} height={6} viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth={1}>
          <rect x="1" y="1" width="6" height="6" rx="1" />
          <path d="M2.5 5.5V4M4 5.5V2.5M5.5 5.5V3.5" />
        </svg>
      )}
      {children}
    </div>
  );
}

function Card({
  children,
  t,
  title,
  right,
  style,
}: {
  children?: React.ReactNode;
  t: Tone;
  title?: string;
  right?: React.ReactNode;
  style?: React.CSSProperties;
}) {
  return (
    <div
      style={{
        background: t.card,
        border: `1px solid ${t.cardBorder}`,
        borderRadius: 9,
        padding: 9,
        minWidth: 0,
        boxShadow: t.isDark ? "none" : "0 1px 3px rgba(23,18,15,0.04)",
        ...style,
      }}
    >
      {title && (
        <div style={{ display: "flex", alignItems: "center", gap: 4, marginBottom: 7 }}>
          <div style={{ fontSize: 7.5, fontWeight: 600, color: t.muted, whiteSpace: "nowrap" }}>{title}</div>
          <div style={{ flex: 1 }} />
          {right}
        </div>
      )}
      {children}
    </div>
  );
}

function Select({ children, t, fade = 1 }: { children: React.ReactNode; t: Tone; fade?: number }) {
  return (
    <div
      style={{
        fontSize: 5.5,
        color: t.fg,
        border: `1px solid ${t.pillBorder}`,
        borderRadius: 3.5,
        padding: "2px 5px",
        whiteSpace: "nowrap",
        background: t.isDark ? "rgba(255,255,255,0.04)" : "#ffffff",
      }}
    >
      <span style={{ opacity: fade }}>{children}</span> ▾
    </div>
  );
}

const whole = (n: number) => Math.round(n).toLocaleString("en-US");

/**
 * The trend beside a stat: a faint fill, the line, a dot on today.
 *
 * It takes exactly the room the figure and its pill leave in the card,
 * however wide the number is, so it can never run past the card's edge.
 * The drawing is stretched sideways to fit (its strokes keep their
 * weight); the dot is laid over it so it stays round.
 */
function Spark({ points, t }: { points: number[]; t: Tone }) {
  const W = 46;
  const H = 15;
  const xy = points.map((v, i) => [(i / (points.length - 1)) * (W - 3), 2 + (1 - v) * (H - 4)] as const);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`).join(" ");
  const [ex, ey] = xy[xy.length - 1];
  return (
    <div style={{ position: "relative", flex: 1, minWidth: 0, maxWidth: W, height: H }}>
      <svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ display: "block" }}>
        <path d={`${line} L${ex.toFixed(2)} ${H} L0 ${H} Z`} fill={t.accent} fillOpacity={0.1} stroke="none" />
        <path d={line} fill="none" stroke={t.accent} strokeWidth={1.1} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div
        style={{
          position: "absolute",
          left: `${(ex / W) * 100}%`,
          top: ey,
          width: 3,
          height: 3,
          marginLeft: -1.5,
          marginTop: -1.5,
          borderRadius: 999,
          background: t.accent,
        }}
      />
    </div>
  );
}

/** Stat card: what it counts, the figure, how it moved, and its trend. */
function Stat({
  label,
  value,
  delta,
  caption,
  spark,
  glyph,
  t,
}: {
  label: string;
  value: number;
  delta: number;
  caption: string;
  spark: number[];
  glyph: string;
  t: Tone;
}) {
  const d = Math.round(delta);
  const up = d >= 0;
  const pillBg = t.isDark ? (up ? "rgba(52,199,89,0.2)" : "rgba(255,69,58,0.22)") : up ? "#e3f6e8" : "#fde6e8";
  const pillFg = t.isDark ? (up ? "#5fdc82" : "#ff7a72") : up ? "#22973f" : "#cf2f3d";
  return (
    <Card t={t} style={{ flex: 1, padding: "7px 8px 6px", overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ fontSize: 6.3, color: t.muted, whiteSpace: "nowrap" }}>{label}</div>
        <svg width={8} height={8} viewBox="0 0 12 12" fill="none" stroke={t.muted} strokeWidth={1} strokeLinecap="round">
          <path d={glyph} />
        </svg>
      </div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 4, marginTop: 4 }}>
        <div style={{ fontSize: 15.5, fontWeight: 800, color: t.fg, letterSpacing: "-0.03em", lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
          {whole(value)}
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 1.5 }}>
          <div
            style={{
              fontSize: 5.3,
              fontWeight: 700,
              color: pillFg,
              background: pillBg,
              borderRadius: 999,
              padding: "1px 3.5px",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {up ? "+" : ""}
            {d.toLocaleString("en-US")}
          </div>
          <div style={{ fontSize: 5, color: t.muted, whiteSpace: "nowrap" }}>{caption}</div>
        </div>
        <div style={{ flex: 1, minWidth: 0, display: "flex", justifyContent: "flex-end" }}>
          <Spark points={spark} t={t} />
        </div>
      </div>
    </Card>
  );
}

/* ---------------------------------------------------------------- */
/* Overview — mirrors the live analytics page                        */
/* ---------------------------------------------------------------- */

const STATS: [string, string, string][] = [
  ["Total Redprint Members", "This month", "M6 6a2 2 0 100-4 2 2 0 000 4zM2.5 10.5a3.5 3.5 0 017 0"],
  ["Workouts Tracked", "vs. November", "M2 5v2M10 5v2M3.5 4v4M8.5 4v4M3.5 6h5"],
  ["Video Views", "vs. November", "M1.5 6s1.8-3 4.5-3 4.5 3 4.5 3-1.8 3-4.5 3S1.5 6 1.5 6zM6 7.2a1.2 1.2 0 100-2.4 1.2 1.2 0 000 2.4z"],
  ["App Visits", "vs. November", "M4 1.5h4a1 1 0 011 1v7a1 1 0 01-1 1H4a1 1 0 01-1-1v-7a1 1 0 011-1zM5.5 9h1"],
];

function Overview({ data, fade, t }: { data: DashData; fade: number; t: Tone }) {
  return (
    <>
      <div style={{ display: "flex", gap: 7, marginBottom: 7 }}>
        {STATS.map(([label, caption, glyph], i) => (
          <Stat key={label} label={label} caption={caption} glyph={glyph} value={data.stats[i].value} delta={data.stats[i].delta} spark={data.stats[i].spark} t={t} />
        ))}
      </div>

      <div style={{ display: "flex", gap: 7, marginBottom: 7 }}>
        <Card
          t={t}
          title="Total User Demographics"
          right={
            <>
              <Select t={t}>All time</Select>
              <Select t={t} fade={fade}>
                {data.groupLabel}
              </Select>
            </>
          }
          style={{ flex: 1, height: 150 }}
        >
          <Demographics data={data} fade={fade} t={t} />
        </Card>
        <Card
          t={t}
          title="Engagement"
          right={
            <>
              <Select t={t}>December 2026</Select>
              <Select t={t}>Workouts</Select>
            </>
          }
          style={{ flex: 1, height: 150 }}
        >
          <Engagement data={data} fade={fade} t={t} />
        </Card>
      </div>

      {/* Third row runs off the bottom of the panel on purpose. */}
      <div style={{ display: "flex", gap: 7 }}>
        <Card
          t={t}
          title="Top Exercises"
          right={
            <>
              <Select t={t}>December 2026</Select>
              <div style={{ fontSize: 5.5, color: t.muted }}>vs</div>
              <Select t={t}>November 2026</Select>
            </>
          }
          style={{ flex: 2.3, height: 170 }}
        >
          <TopExercises data={data} t={t} />
        </Card>
        <Card
          t={t}
          title="Top Videos"
          right={<div style={{ fontSize: 5.5, color: t.fg, whiteSpace: "nowrap" }}>See more &gt;</div>}
          style={{ flex: 1, height: 170 }}
        >
          <TopVideos data={data} fade={fade} t={t} />
        </Card>
      </div>
    </>
  );
}

/** Members by group: the list on the left, the same shares as a ring on the right. */
function Demographics({ data, fade, t }: { data: DashData; fade: number; t: Tone }) {
  const total = data.groups.reduce((a, g) => a + g.count, 0) || 1;
  const shares = data.groups.map((g) => g.count / total);
  // The biggest group is the one called out, in the list and in the ring's middle.
  const lead = shares.indexOf(Math.max(...shares));
  const tint = (i: number) => 1 - (i / (data.groups.length - 1)) * 0.78;

  const R = 30;
  const C = 2 * Math.PI * R;
  const GAP = 2.4;
  // Where each slice starts round the ring: the shares before it, summed.
  const starts = shares.map((_, i) => shares.slice(0, i).reduce((a, b) => a + b, 0) * C);

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, height: 118 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 1.5, flex: 1, minWidth: 0 }}>
        {data.groups.map((g, i) => (
          <div
            key={i}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              padding: "3px 4px",
              borderRadius: 4,
              background: i === lead ? `${t.accent}1f` : "transparent",
            }}
          >
            <div style={{ width: 5.5, height: 5.5, borderRadius: 1.8, background: t.accent, opacity: tint(i), flexShrink: 0 }} />
            <div style={{ fontSize: 6.3, color: t.fg, fontWeight: i === lead ? 700 : 400, whiteSpace: "nowrap", opacity: fade }}>{g.label}</div>
            <div style={{ fontSize: 6.3, color: t.muted, fontVariantNumeric: "tabular-nums" }}>{Math.round(shares[i] * 100)}%</div>
            <div style={{ flex: 1 }} />
            <div style={{ fontSize: 6.3, color: t.muted, fontVariantNumeric: "tabular-nums" }}>{whole(g.count)}</div>
          </div>
        ))}
      </div>
      <div style={{ position: "relative", width: 92, height: 92, flexShrink: 0 }}>
        <svg width={92} height={92} viewBox="0 0 92 92">
          <g transform="rotate(-90 46 46)">
            {shares.map((share, i) => {
              const dash = Math.max(0, share * C - GAP);
              return (
                <circle
                  key={i}
                  cx={46}
                  cy={46}
                  r={R}
                  fill="none"
                  stroke={t.accent}
                  strokeOpacity={tint(i)}
                  strokeWidth={14}
                  strokeDasharray={`${dash} ${C - dash}`}
                  strokeDashoffset={-starts[i]}
                />
              );
            })}
          </g>
        </svg>
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div style={{ fontSize: 6.5, fontWeight: 700, color: t.fg, opacity: fade, whiteSpace: "nowrap" }}>{data.groups[lead].label}</div>
          <div style={{ fontSize: 6, color: t.muted, fontVariantNumeric: "tabular-nums" }}>{Math.round(shares[lead] * 100)}%</div>
        </div>
      </div>
    </div>
  );
}

/** Workouts this month by group, busiest first. */
function Engagement({ data, fade, t }: { data: DashData; fade: number; t: Tone }) {
  const max = Math.max(...data.engagement.map((g) => g.count)) || 1;
  return (
    <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", height: 118, padding: "2px 0" }}>
      {data.engagement.map((g, i) => (
        <div key={i} style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <div style={{ fontSize: 6.5, color: t.fg, fontWeight: i === 0 ? 700 : 400, width: 46, flexShrink: 0, whiteSpace: "nowrap", opacity: fade }}>{g.label}</div>
          <div style={{ flex: 1, height: 5, borderRadius: 3, background: t.track, overflow: "hidden" }}>
            <div style={{ width: `${(g.count / max) * 100}%`, height: "100%", borderRadius: 3, background: t.second }} />
          </div>
          <div style={{ fontSize: 6.5, color: t.fg, width: 22, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{whole(g.count)}</div>
        </div>
      ))}
    </div>
  );
}

function Split({ label, parts, t }: { label: string; parts: [string, number, string][]; t: Tone }) {
  return (
    <div>
      <div style={{ fontSize: 6.3, color: t.fg, marginBottom: 3 }}>
        {label} <span style={{ color: t.muted }}>Dec 2026</span>
      </div>
      <div style={{ display: "flex", gap: 1.5, height: 13 }}>
        {parts.map(([name, pct, colour], i) => (
          <div
            key={name}
            style={{
              width: `${pct}%`,
              background: colour,
              borderRadius: 2.5,
              display: "flex",
              alignItems: "center",
              paddingLeft: 4,
              overflow: "hidden",
              // The palest part carries no label of its own: it is named in the key below.
              fontSize: 6,
              fontWeight: 700,
              color: i === 2 ? "transparent" : inkOn(colour),
              whiteSpace: "nowrap",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {name} {Math.round(pct)}%
          </div>
        ))}
      </div>
    </div>
  );
}

function TopExercises({ data, t }: { data: DashData; t: Tone }) {
  const pale = t.isDark ? lighten(t.accent, 20) : lighten(t.accent, 72);
  return (
    <div style={{ display: "flex", gap: 10, height: 140 }}>
      <Radar now={data.radar} before={data.radarPrev} t={t} />
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 7, paddingTop: 6 }}>
        <div>
          <Split
            label="Upper vs. lower body"
            t={t}
            parts={[
              ["Upper", data.upper, t.accent],
              ["Lower", data.lower, t.second],
              ["Core", data.core, pale],
            ]}
          />
          <div style={{ display: "flex", alignItems: "center", gap: 3, marginTop: 3, fontSize: 5.8, color: t.muted, fontVariantNumeric: "tabular-nums" }}>
            <span style={{ width: 4.5, height: 4.5, borderRadius: 1.2, background: pale }} />
            Core {Math.round(data.core)}%
          </div>
        </div>
        <Split
          label="Push vs. pull"
          t={t}
          parts={[
            ["Push", data.push, t.accent],
            ["Pull", 100 - data.push, t.second],
          ]}
        />
      </div>
    </div>
  );
}

/** This month's spread across muscle groups, over last month's as a dashed outline. */
function Radar({ now, before, t }: { now: number[]; before: number[]; t: Tone }) {
  // Room is left round the web for the axis names: the widest ("Shoulders") sits out to the side.
  const cx = 68;
  const cy = 60;
  const R = 40;
  const pt = (i: number, r: number) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / RADAR_AXES.length;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r] as const;
  };
  const poly = (values: number[]) => values.map((v, i) => pt(i, R * v).map((n) => n.toFixed(2)).join(",")).join(" ");
  const ring = (f: number) => RADAR_AXES.map((_, i) => pt(i, R * f).join(",")).join(" ");
  const grid = t.isDark ? "rgba(255,255,255,0.12)" : "#e6e3e3";

  return (
    <svg width={136} height={120} viewBox="0 0 136 120" style={{ flexShrink: 0, marginTop: -2 }}>
      {[0.25, 0.5, 0.75, 1].map((f) => (
        <polygon key={f} points={ring(f)} fill="none" stroke={grid} strokeWidth={0.6} />
      ))}
      {RADAR_AXES.map((_, i) => {
        const [x, y] = pt(i, R);
        return <line key={i} x1={cx} y1={cy} x2={x} y2={y} stroke={grid} strokeWidth={0.6} />;
      })}
      <polygon points={poly(before)} fill={t.second} fillOpacity={0.08} stroke={t.second} strokeWidth={1} strokeDasharray="2.2 1.8" strokeLinejoin="round" />
      <polygon points={poly(now)} fill={t.accent} fillOpacity={0.16} stroke={t.accent} strokeWidth={1.2} strokeLinejoin="round" />
      {before.map((v, i) => {
        const [x, y] = pt(i, R * v);
        return <circle key={`b${i}`} cx={x} cy={y} r={1.5} fill={t.second} />;
      })}
      {now.map((v, i) => {
        const [x, y] = pt(i, R * v);
        return <circle key={`n${i}`} cx={x} cy={y} r={1.6} fill={t.accent} />;
      })}
      {RADAR_AXES.map((label, i) => {
        const [x, y] = pt(i, R + 9);
        return (
          <text key={label} x={x} y={y} fontSize={5.5} fill={t.muted} textAnchor="middle" dominantBaseline="middle">
            {label}
          </text>
        );
      })}
    </svg>
  );
}

function TopVideos({ data, fade, t }: { data: DashData; fade: number; t: Tone }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
      {data.videos.map((v, i) => (
        <div
          key={i}
          style={{
            background: t.isDark ? "rgba(255,255,255,0.05)" : "#f5f4f4",
            borderRadius: 5,
            padding: "6px 7px",
          }}
        >
          <div style={{ fontSize: 6.5, fontWeight: 600, color: t.fg, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", opacity: fade }}>
            {v.title}
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 4, marginTop: 2.5, fontSize: 5.8, color: t.muted }}>
            <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", opacity: fade }}>{v.trainer}</span>
            <span style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{whole(v.views)} views</span>
          </div>
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* Feature variants — the same window on two other pages             */
/* ---------------------------------------------------------------- */

function SimpleStat({ value, label, delta, t }: { value: string; label: string; delta?: string; t: Tone }) {
  return (
    <Card t={t} style={{ flex: 1 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 5 }}>
        <div style={{ fontSize: 16, fontWeight: 800, color: t.fg, letterSpacing: "-0.03em" }}>
          {value}
        </div>
        {delta && (
          <div
            style={{
              fontSize: 6,
              fontWeight: 700,
              color: t.isDark ? "#5fdc82" : "#22973f",
              background: t.isDark ? "rgba(52,199,89,0.2)" : "#e3f6e8",
              borderRadius: 999,
              padding: "1.5px 4px",
            }}
          >
            {delta}
          </div>
        )}
      </div>
      <div style={{ fontSize: 6, color: t.muted, marginTop: 2 }}>{label}</div>
    </Card>
  );
}

/** What a row's status pill is drawn in: the web app's own state colours. */
const STATE = {
  red: { dark: "#FF4D4D", light: "#DC2626" },
  amber: { dark: "#F5B544", light: "#D97706" },
  purple: { dark: "#B197FC", light: "#7C3AED" },
  green: { dark: "#34D399", light: "#16A34A" },
  grey: { dark: "#9CA3AF", light: "#6B7280" },
};
type Row = { title: string; sub: string; status: string; tone: keyof typeof STATE; done?: boolean };

/** A list that fills its card top to bottom, however many rows it has. */
function ListRows({ rows, t }: { rows: Row[]; t: Tone }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 5, height: 262 }}>
      {rows.map((row) => {
        const colour = STATE[row.tone][t.isDark ? "dark" : "light"];
        return (
          <div
            key={row.title}
            style={{
              flex: 1,
              minHeight: 0,
              display: "flex",
              alignItems: "center",
              gap: 8,
              border: `1px solid ${t.cardBorder}`,
              borderRadius: 6,
              padding: "0 9px",
              opacity: row.done ? 0.6 : 1,
            }}
          >
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 7.3, fontWeight: 700, color: t.fg, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{row.title}</div>
              <div style={{ fontSize: 6.2, color: t.muted, marginTop: 1.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{row.sub}</div>
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 3,
                flexShrink: 0,
                fontSize: 6,
                fontWeight: 700,
                color: colour,
                background: `${colour}26`,
                borderRadius: 999,
                padding: "2.5px 6px",
                whiteSpace: "nowrap",
              }}
            >
              <span style={{ width: 3, height: 3, borderRadius: 999, background: colour }} />
              {row.status}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Messages({ t }: { t: Tone }) {
  return (
    <>
      <div style={{ display: "flex", gap: 7, marginBottom: 7 }}>
        <SimpleStat value="1,204" label="Reachable members" t={t} />
        <SimpleStat value="62%" label="Average open rate" delta="+9%" t={t} />
        <SimpleStat value="5" label="Sent this month" t={t} />
      </div>
      <Card t={t} title="Announcements" right={<Select t={t}>This month</Select>} style={{ height: 296 }}>
        <ListRows
          t={t}
          rows={[
            { title: "Holiday hours", sub: "98% delivered · 1,204 members", status: "Sent", tone: "green" },
            { title: "New squat racks are live", sub: "62% opened · 1,204 members", status: "Sent", tone: "green" },
            { title: "Winter challenge starts Monday", sub: "Goes out Dec 14 · 1,204 members", status: "Scheduled", tone: "amber" },
            { title: "Pool closed Thursday morning", sub: "71% opened · 380 members", status: "Sent", tone: "green" },
            { title: "Trainer spotlight: Coach Maya", sub: "58% opened · 1,204 members", status: "Sent", tone: "green" },
            { title: "January class schedule", sub: "Not sent yet", status: "Draft", tone: "grey" },
          ]}
        />
      </Card>
    </>
  );
}

function Maintenance({ t }: { t: Tone }) {
  return (
    <>
      <div style={{ display: "flex", gap: 7, marginBottom: 7 }}>
        <SimpleStat value="6" label="Open reports" t={t} />
        <SimpleStat value="1.4d" label="Median time to fix" delta="38% faster" t={t} />
        <SimpleStat value="11" label="Resolved this month" t={t} />
      </div>
      <Card t={t} title="Maintenance queue" right={<Select t={t}>Tap-reported</Select>} style={{ height: 296 }}>
        <ListRows
          t={t}
          rows={[
            { title: "Treadmill 7", sub: "Belt slipping at high speed · Reported in the app", status: "Reported", tone: "red" },
            { title: "Chest Press 2", sub: "Seat adjustment knob missing · Staff", status: "Reported", tone: "red" },
            { title: "Power Rack 5", sub: "Safety bar pin sticking · Front desk", status: "Reported", tone: "red" },
            { title: "Cable Crossover 3", sub: "Frayed cable, left side · Facilities", status: "In progress", tone: "amber" },
            { title: "Lat Pulldown 3", sub: "Pulley noise · Facilities", status: "In progress", tone: "amber" },
            { title: "Elliptical 4", sub: "Console not powering on · Part due in 4 days", status: "Waiting on parts", tone: "purple" },
            { title: "Leg Press 2", sub: "Torn seat pad · Fixed 2 days ago", status: "Resolved", tone: "green", done: true },
          ]}
        />
      </Card>
    </>
  );
}
