"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Reveal } from "@/components/gyms/GymUI";
import { cn } from "@/lib/utils";
import { useTheme } from "@/lib/useTheme";
import { forGyms } from "@/lib/content/for-gyms";
import { MODELS, buildSampleFacility, floorName, type Condition, type Facility, type Machine } from "@/lib/gyms/facility/sample";
import { RAMP, heatAlpha, heatCss } from "@/lib/gyms/facility/heat";
import type { Projector, SceneId, Stage } from "@/components/gyms/facility/stage";

/*
 * The floor showcase: the product's 3D facility model, playing a loop
 * of three shots, with the page's own labels laid over it.
 *
 *   heat     the whole gym under its usage heat; the busiest and the
 *            idlest machines called out
 *   machine  the camera closes in on one machine; its profile docks
 *            beside it
 *   status   the heat clears; a pin drops on every machine with a
 *            reported issue or a failing tag
 *
 * The 3D stage (three.js, the equipment models) is its own chunk and is
 * only fetched once the section is close to the viewport. It stops
 * drawing whenever the section is off screen. Everything that moves
 * with the camera, the callouts and pins, is HTML: the stage hands back
 * a projector every frame and `place` writes transforms straight to
 * the DOM, so nothing here re-renders at frame rate.
 */

const SCENES = forGyms.floor.scenes;
const DURATION: Record<SceneId, number> = { heat: 9, machine: 8, status: 9 };
const FOCUS = "Power Rack 3";
const STORY = 34; // as the stage: metres between floors
const STEM = 2.4; // a pin's height above its machine
/**
 * What the model keeps clear of, in px: the docked panel on the right
 * at desktop widths, the floor labels on the left, the callouts above,
 * the legend below.
 */
const insets = () => {
  const w = window.innerWidth;
  if (w >= 1280) return { l: 150, r: 356, t: 84, b: 48 };
  if (w >= 1024) return { l: 76, r: 348, t: 84, b: 48 };
  if (w >= 640) return { l: 76, r: 28, t: 84, b: 48 };
  return { l: 80, r: 14, t: 70, b: 40 };
};

const TONE: Record<Exclude<Condition, "in_service">, { dark: string; light: string; label: string }> = {
  out_of_order: { dark: "#FF4D4D", light: "#DC2626", label: "Out of order" },
  open_issue: { dark: "#F5B544", light: "#D97706", label: "Open issue" },
  tag_alert: { dark: "#9CA3AF", light: "#6B7280", label: "Tag alert" },
};

type Anchor = {
  key: string;
  at: [number, number, number];
  /** A second point, straight below: the pin's stem runs down to it. */
  foot?: [number, number, number];
  /** Has a card centred over it, to be kept inside the stage. */
  card?: boolean;
};

const yOf = (f: Facility, m: Machine) => ((f.floors.find((fl) => fl.id === m.floorId)?.level ?? 1) - 1) * STORY;
const topOf = (f: Facility, m: Machine): [number, number, number] => [m.x, yOf(f, m) + (MODELS[m.modelId]?.size[2] ?? 1.4), m.y];

export function FloorShowcase() {
  const facility = useMemo(() => buildSampleFacility(), []);
  const focus = facility.byName.get(FOCUS)!;
  const isDark = useTheme() === "dark";
  const accent = isDark ? "#ff3b34" : "#e4231c";

  const [scene, setScene] = useState(0);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<Stage | null>(null);
  const progress = useRef<(HTMLElement | null)[]>([]);
  // Read by the frame loop, which outlives any one render.
  const live = useRef({ scene: 0, startedAt: 0, clock: 0, ready: false, auto: true });

  const alerts = useMemo(() => facility.machines.filter((m) => m.condition !== "in_service"), [facility]);
  const hot2 = facility.byName.get("Iso Chest Press 1")!;
  const cold = facility.byName.get("Chest Press 3")!;
  const anchors = useMemo<Anchor[]>(() => {
    const list: Anchor[] = [
      { key: "floor:f1", at: [0, 0, 36] },
      { key: "floor:f2", at: [0, STORY, 22] },
      { key: "floor:door", at: [10, 0, 36] },
      { key: "hot:1", at: topOf(facility, focus), card: true },
      { key: "hot:2", at: topOf(facility, hot2), card: true },
      { key: "cold:1", at: topOf(facility, cold), card: true },
      { key: "focus", at: topOf(facility, focus), card: true },
    ];
    alerts.forEach((m) => {
      const top = topOf(facility, m);
      list.push({ key: `pin:${m.id}`, at: [top[0], top[1] + STEM, top[2]], foot: top });
    });
    return list;
  }, [facility, focus, hot2, cold, alerts]);

  // The stage: fetched when the section nears the viewport, drawn only while it is on screen.
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return undefined;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    live.current.auto = !reducedMotion;
    let stage: Stage | null = null;
    let cancelled = false;
    let onScreen = false;

    // The labels are found by their `data-anchor` once, then kept. Each card's half width
    // is measured once per layout rather than every frame.
    const els = new Map<string, HTMLElement>();
    wrap.querySelectorAll<HTMLElement>("[data-anchor]").forEach((el) => els.set(el.dataset.anchor!, el));
    const halves = new Map<string, number>();
    let stageW = canvas.clientWidth;
    const place = (project: Projector, clock: number) => {
      const l = live.current;
      l.clock = clock;
      anchors.forEach((a) => {
        const el = els.get(a.key);
        if (!el) return;
        const [x, y] = project(...a.at);
        el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
        if (a.foot) el.style.setProperty("--stem", `${Math.max(0, project(...a.foot)[1] - y).toFixed(1)}px`);
        if (a.card) {
          // The dot stays on the machine; the card slides sideways to stay inside the stage.
          let half = halves.get(a.key);
          if (half === undefined) {
            half = (el.querySelector<HTMLElement>("[data-card]")?.offsetWidth ?? 0) / 2;
            halves.set(a.key, half);
          }
          const dx = Math.min(stageW - half - 10, Math.max(half + 10, x)) - x;
          el.style.setProperty("--dx", `${dx.toFixed(1)}px`);
        }
      });
      if (!l.ready) return;
      // The loop: fill the active tab's bar, then move on.
      const id = SCENES[l.scene].id;
      const k = Math.min(1, (clock - l.startedAt) / DURATION[id]);
      const bar = progress.current[l.scene];
      if (bar) bar.style.transform = `scaleX(${l.auto ? k : 1})`;
      if (k >= 1 && l.auto) {
        l.scene = (l.scene + 1) % SCENES.length;
        l.startedAt = clock;
        setScene(l.scene);
      }
    };

    const load = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        load.disconnect();
        import("@/components/gyms/facility/stage").then(({ createStage }) => {
          if (cancelled) return;
          stage = createStage({
            canvas,
            facility,
            focus,
            isDark: document.documentElement.getAttribute("data-theme") !== "light",
            accent: document.documentElement.getAttribute("data-theme") === "light" ? "#e4231c" : "#ff3b34",
            reducedMotion,
            inset: insets,
            onFrame: place,
            onReady: () => {
              // The first scene's clock starts once the machines are in, with room for them to land.
              live.current.ready = true;
              live.current.startedAt = live.current.clock + 1.2;
              setReady(true);
            },
            onFail: () => setFailed(true),
          });
          stageRef.current = stage;
          if (!stage) return;
          stage.setScene(SCENES[live.current.scene].id, true);
          stage.setRunning(onScreen);
          if (process.env.NODE_ENV !== "production") {
            (window as unknown as { __floorStage?: Stage }).__floorStage = stage;
          }
        });
      },
      { rootMargin: "700px 0px" },
    );
    load.observe(wrap);

    const play = new IntersectionObserver(
      (entries) => {
        onScreen = entries.some((e) => e.isIntersecting);
        stage?.setRunning(onScreen);
      },
      { threshold: 0.05 },
    );
    play.observe(wrap);

    const resize = new ResizeObserver(() => {
      halves.clear();
      stageW = canvas.clientWidth;
      stage?.resize();
    });
    resize.observe(canvas);

    return () => {
      cancelled = true;
      load.disconnect();
      play.disconnect();
      resize.disconnect();
      stage?.dispose();
      stageRef.current = null;
    };
  }, [facility, focus, anchors]);

  useEffect(() => {
    stageRef.current?.setScene(SCENES[scene].id);
  }, [scene]);
  useEffect(() => {
    stageRef.current?.setTheme(isDark, accent);
  }, [isDark, accent]);

  const jump = (i: number) => {
    const l = live.current;
    l.scene = i;
    l.startedAt = l.clock;
    progress.current.forEach((bar, k) => bar && (bar.style.transform = `scaleX(${k === i && !l.auto ? 1 : 0})`));
    setScene(i);
  };

  const id = SCENES[scene].id;
  const on = (s: SceneId) => ready && id === s;

  return (
    <section id="floor" className="relative px-6 py-24 sm:px-10 md:py-28">
      <div className="mx-auto max-w-[1240px]">
        <Reveal className="mx-auto max-w-[760px] text-center">
          <span
            className="font-body inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em]"
            style={{ border: "1px solid var(--gym-border)", color: "var(--gym-muted)" }}
          >
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: "var(--gym-accent)" }} />
            {forGyms.floor.badge}
          </span>
          <h2
            className="mt-5 text-[2.1rem] font-black leading-[1.05] tracking-tight sm:text-[2.75rem]"
            style={{ fontWeight: 900, color: "var(--gym-fg)" }}
          >
            {forGyms.floor.heading}
          </h2>
          <p className="font-body mx-auto mt-4 max-w-[600px] text-[16px] leading-relaxed" style={{ color: "var(--gym-muted)" }}>
            {forGyms.floor.subhead}
          </p>
        </Reveal>

        <Reveal delay={0.08} className="mt-12">
          <div ref={wrapRef} className="relative">
            {/* The stage. */}
            <div
              className={cn(
                "relative h-[440px] overflow-hidden rounded-3xl bg-[#060606] light:bg-[#f3f0ea] sm:h-[560px] lg:h-[660px]",
                failed && "hidden",
              )}
              style={{ border: "1px solid var(--gym-border)" }}
            >
              <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden />

              {/* Everything pinned to the model. */}
              <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
                <FloorLabel anchor="floor:f1" show={ready}>
                  Floor 1
                </FloorLabel>
                <FloorLabel anchor="floor:f2" show={ready}>
                  Floor 2<span className="hidden xl:inline"> · Mezzanine</span>
                </FloorLabel>
                <FloorLabel anchor="floor:door" show={ready} below>
                  Entrance
                </FloorLabel>

                <Callout anchor="hot:1" show={on("heat")} delay={1.6} eyebrow="Busiest" tone={RAMP[2]} title={focus.name} value={`${focus.hours} h`} />
                <Callout anchor="hot:2" show={on("heat")} delay={2.1} eyebrow="Busy" tone={RAMP[2]} title={hot2.name} value={`${hot2.hours} h`} />
                <Callout anchor="cold:1" show={on("heat")} delay={2.6} eyebrow="Idle" tone={RAMP[0]} title={cold.name} value={`${cold.hours} h`} />

                <Callout anchor="focus" show={on("machine")} delay={1.1} eyebrow="Tag RP-8AC6" tone={accent} title={focus.name} value="In service" stem={64} />

                {alerts.map((m, i) => (
                  <Pin
                    key={m.id}
                    anchor={`pin:${m.id}`}
                    show={on("status")}
                    delay={0.7 + i * 0.09}
                    condition={m.condition as Exclude<Condition, "in_service">}
                    isDark={isDark}
                    label={PIN_NOTES[m.name] ? { title: m.name, note: PIN_NOTES[m.name] } : undefined}
                  />
                ))}
              </div>

              {/* What the colours mean, bottom left. */}
              <div className="pointer-events-none absolute bottom-5 left-5 right-5 lg:right-auto">
                <Legend show={ready && id !== "status"}>
                  <span>Less used</span>
                  <span className="h-1.5 w-24 rounded-full" style={{ background: `linear-gradient(90deg, ${RAMP.join(", ")})` }} />
                  <span>Most used</span>
                  <span className="hidden opacity-60 sm:inline">· Last 30 days</span>
                </Legend>
                <Legend show={on("status")}>
                  {(Object.keys(TONE) as (keyof typeof TONE)[]).map((c) => (
                    <span key={c} className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full" style={{ background: TONE[c][isDark ? "dark" : "light"] }} />
                      {TONE[c].label}
                    </span>
                  ))}
                </Legend>
              </div>

              <div
                className={cn(
                  "font-body pointer-events-none absolute inset-0 flex items-center justify-center text-[12px] uppercase tracking-[0.18em] transition-opacity duration-700",
                  ready ? "opacity-0" : "opacity-100",
                )}
                style={{ color: "var(--gym-muted)" }}
              >
                <span className="animate-pulse">Building the floor</span>
              </div>
            </div>

            {/* The docked panel: the product's own sidebar, one view per shot.
                Beside the model on desktop, under it below that. */}
            <div
              className={cn(
                "mt-4 grid lg:absolute lg:inset-y-5 lg:right-5 lg:mt-0 lg:w-[308px]",
                failed && "lg:static lg:w-auto lg:grid-cols-3 lg:gap-4",
              )}
            >
              <Panel show={failed || id === "heat"} stack={!failed}>
                <BusiestPanel facility={facility} live={failed || on("heat")} />
              </Panel>
              <Panel show={failed || id === "machine"} stack={!failed}>
                <MachinePanel facility={facility} machine={focus} live={failed || on("machine")} accent={accent} />
              </Panel>
              <Panel show={failed || id === "status"} stack={!failed}>
                <StatusPanel facility={facility} isDark={isDark} />
              </Panel>
            </div>
          </div>

          {/* The loop's three shots. Each fills as it plays; any can be picked. */}
          <div className={cn("mt-6 grid grid-cols-3 gap-3 sm:gap-6", failed && "hidden")} role="tablist" aria-label="Floor model views">
            {SCENES.map((s, i) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={scene === i}
                onClick={() => jump(i)}
                className="group text-left"
              >
                <div className="h-[2px] w-full overflow-hidden rounded-full" style={{ background: "var(--gym-border)" }}>
                  <div
                    ref={(el) => {
                      progress.current[i] = el;
                    }}
                    className="h-full w-full origin-left"
                    style={{ background: "var(--gym-accent)", transform: "scaleX(0)", opacity: scene === i ? 1 : 0 }}
                  />
                </div>
                <div className="font-body mt-3 flex items-baseline gap-2 text-[11px] font-semibold uppercase tracking-[0.16em]">
                  <span className="tabular-nums" style={{ color: scene === i ? "var(--gym-accent)" : "var(--gym-muted)" }}>
                    {String(i + 1).padStart(2, "0")}
                  </span>
                </div>
                <div
                  className="mt-1 text-[15px] font-extrabold leading-tight tracking-[-0.02em] transition-colors sm:text-[18px]"
                  style={{ color: scene === i ? "var(--gym-fg)" : "var(--gym-muted)" }}
                >
                  {s.label}
                </div>
                <p className="font-body mt-1.5 hidden text-[13.5px] leading-relaxed sm:block" style={{ color: "var(--gym-muted)" }}>
                  {s.description}
                </p>
              </button>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/** The few pins that say what is wrong; the rest are just pins. */
const PIN_NOTES: Record<string, string> = {
  "Treadmill 7": "Belt slipping. Reported in the app.",
  "Cable Crossover 3": "Frayed cable. Repair in progress.",
  "Leg Curl 2": "Tag silent for 26 hours.",
};

/* ------------------------------------------------------------------ */
/* Labels over the model                                               */
/* ------------------------------------------------------------------ */

const CARD = "rounded-xl bg-black/75 light:bg-white/90 backdrop-blur-md";

function FloorLabel({ anchor, show, below, children }: { anchor: string; show: boolean; below?: boolean; children: React.ReactNode }) {
  return (
    <div data-anchor={anchor} className="absolute left-0 top-0 will-change-transform">
      <div
        className={cn(
          "font-body absolute whitespace-nowrap text-[9px] font-bold uppercase tracking-[0.2em] transition-opacity duration-700 sm:text-[10.5px]",
          below ? "right-2 top-2 hidden sm:block" : "right-3 -translate-y-1/2",
          show ? "opacity-100" : "opacity-0",
        )}
        style={{ color: "var(--gym-muted)" }}
      >
        {children}
      </div>
    </div>
  );
}

function Callout({
  anchor,
  show,
  delay,
  eyebrow,
  tone,
  title,
  value,
  stem = 46,
}: {
  anchor: string;
  show: boolean;
  delay: number;
  eyebrow: string;
  tone: string;
  title: string;
  value: string;
  stem?: number;
}) {
  return (
    <div data-anchor={anchor} className="absolute left-0 top-0 will-change-transform">
      <div
        className="transition-[opacity,transform] duration-500 ease-out"
        style={{
          opacity: show ? 1 : 0,
          transform: show ? "none" : "translateY(8px)",
          transitionDelay: show ? `${delay}s` : "0s",
        }}
      >
        <span className="absolute h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ background: tone, boxShadow: `0 0 0 4px ${tone}33` }} />
        <span className="absolute w-px -translate-x-1/2" style={{ height: stem, top: -stem, background: tone, opacity: 0.7 }} />
        <div
          data-card
          className={cn(CARD, "absolute whitespace-nowrap px-3 py-2")}
          style={{ bottom: stem, border: "1px solid var(--gym-border)", transform: "translateX(calc(-50% + var(--dx, 0px)))" }}
        >
          <div className="font-body text-[9px] font-bold uppercase tracking-[0.16em]" style={{ color: tone }}>
            {eyebrow}
          </div>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span className="text-[13px] font-extrabold tracking-[-0.01em]" style={{ color: "var(--gym-fg)" }}>
              {title}
            </span>
            <span className="font-body text-[12px] tabular-nums" style={{ color: "var(--gym-muted)" }}>
              {value}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function Pin({
  anchor,
  show,
  delay,
  condition,
  isDark,
  label,
}: {
  anchor: string;
  show: boolean;
  delay: number;
  condition: Exclude<Condition, "in_service">;
  isDark: boolean;
  label?: { title: string; note: string };
}) {
  const colour = TONE[condition][isDark ? "dark" : "light"];
  const ring = condition === "tag_alert";
  return (
    <div data-anchor={anchor} className="absolute left-0 top-0 will-change-transform">
      <div
        className="transition-[opacity,transform] duration-500"
        style={{
          opacity: show ? 1 : 0,
          transform: show ? "none" : "translateY(-18px)",
          transitionDelay: show ? `${delay}s` : "0s",
          transitionTimingFunction: "cubic-bezier(0.34, 1.56, 0.64, 1)",
        }}
      >
        <span className="absolute left-0 top-0 w-[2px] -translate-x-1/2" style={{ height: "var(--stem, 0px)", background: colour }} />
        <span
          className="absolute flex h-[18px] w-[18px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-[11px] font-black leading-none sm:h-[22px] sm:w-[22px] sm:text-[13px]"
          style={
            ring
              ? { border: `2px dashed ${colour}`, background: isDark ? "#060606" : "#ffffff", color: colour }
              : { background: colour, color: "#ffffff", boxShadow: `0 0 0 3px ${colour}40` }
          }
        >
          {condition === "out_of_order" ? "×" : condition === "open_issue" ? "!" : "•"}
        </span>
        {label && (
          <div
            className={cn(CARD, "absolute bottom-3 left-4 hidden whitespace-nowrap px-3 py-2 sm:block")}
            style={{ border: "1px solid var(--gym-border)" }}
          >
            <div className="text-[13px] font-extrabold tracking-[-0.01em]" style={{ color: "var(--gym-fg)" }}>
              {label.title}
            </div>
            <div className="font-body mt-0.5 text-[11.5px]" style={{ color: "var(--gym-muted)" }}>
              {label.note}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Legend({ show, children }: { show: boolean; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "font-body absolute bottom-0 left-0 flex items-center gap-3 whitespace-nowrap text-[10.5px] font-medium transition-opacity duration-500",
        show ? "opacity-100" : "opacity-0",
      )}
      style={{ color: "var(--gym-muted)" }}
    >
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The docked panels                                                   */
/* ------------------------------------------------------------------ */

function Panel({ show, stack, children }: { show: boolean; stack: boolean; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        CARD,
        "p-5 transition-[opacity,transform] duration-500 lg:overflow-hidden",
        stack && "col-start-1 row-start-1",
        show ? "opacity-100" : "pointer-events-none translate-y-2 opacity-0",
      )}
      style={{ border: "1px solid var(--gym-border)" }}
      aria-hidden={!show}
    >
      {children}
    </div>
  );
}

const PanelTitle = ({ children, right }: { children: React.ReactNode; right?: string }) => (
  <div className="font-body flex items-baseline justify-between text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--gym-muted)" }}>
    <span>{children}</span>
    {right && <span className="normal-case tracking-normal opacity-70">{right}</span>}
  </div>
);

function BusiestPanel({ facility, live }: { facility: Facility; live: boolean }) {
  const top = useMemo(() => [...facility.machines].sort((a, b) => b.hours - a.hours).slice(0, 5), [facility]);
  const max = top[0].hours;
  const hours = ["6a", "", "", "9a", "", "", "12p", "", "", "3p", "", "", "6p", "", "", "9p", ""];
  return (
    <>
      <PanelTitle right="Last 30 days">Busiest</PanelTitle>
      <div className="mt-3 flex flex-col gap-3">
        {top.map((m, i) => (
          <div key={m.id}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="truncate text-[13.5px] font-bold tracking-[-0.01em]" style={{ color: "var(--gym-fg)" }}>
                {m.name}
                <span className="font-body font-normal" style={{ color: "var(--gym-muted)" }}>
                  {" "}
                  · {floorName(facility, m.floorId)}
                </span>
              </span>
              <span className="font-body shrink-0 text-[12.5px] tabular-nums" style={{ color: "var(--gym-fg)" }}>
                {m.hours} h
              </span>
            </div>
            <div className="mt-1.5 h-[3px] overflow-hidden rounded-full" style={{ background: "var(--gym-surface-strong)" }}>
              <div
                className="h-full origin-left rounded-full transition-transform duration-1000 ease-out"
                style={{
                  width: `${(m.hours / max) * 100}%`,
                  background: heatCss(m.heat),
                  transform: live ? "scaleX(1)" : "scaleX(0)",
                  transitionDelay: live ? `${0.5 + i * 0.1}s` : "0s",
                }}
              />
            </div>
          </div>
        ))}
      </div>

      <div className="mt-6 hidden lg:block">
        <PanelTitle>Busy hours</PanelTitle>
        <div className="mt-3 grid grid-cols-[20px_repeat(7,1fr)] gap-x-[3px] gap-y-[3px]">
          <span />
          {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
            <span key={i} className="font-body text-center text-[9px]" style={{ color: "var(--gym-muted)" }}>
              {d}
            </span>
          ))}
          {hours.map((label, h) => (
            <BusyRow key={h} label={label} values={facility.busyHours.map((day) => day[h])} live={live} row={h} />
          ))}
        </div>
      </div>
    </>
  );
}

function BusyRow({ label, values, live, row }: { label: string; values: number[]; live: boolean; row: number }) {
  return (
    <>
      <span className="font-body text-[9px] leading-[9px]" style={{ color: "var(--gym-muted)" }}>
        {label}
      </span>
      {values.map((v, d) => (
        <span
          key={d}
          className="h-[9px] rounded-[2px] transition-opacity duration-500"
          style={{
            background: heatCss(v),
            opacity: live ? 0.25 + 0.75 * heatAlpha(v) : 0,
            transitionDelay: live ? `${0.9 + row * 0.035 + d * 0.02}s` : "0s",
          }}
        />
      ))}
    </>
  );
}

function MachinePanel({ facility, machine, live, accent }: { facility: Facility; machine: Machine; live: boolean; accent: string }) {
  // A month of daily hours that adds up to the machine's total: weekdays heavier, a little noise.
  const daily = useMemo(() => {
    const raw = Array.from({ length: 30 }, (_, i) => {
      const weekday = i % 7 < 5 ? 1 : 0.62;
      return weekday * (1 + 0.28 * Math.sin(i * 1.9) + 0.16 * Math.sin(i * 0.7 + 1));
    });
    const sum = raw.reduce((a, b) => a + b, 0);
    return raw.map((v) => (v / sum) * machine.hours);
  }, [machine]);
  const W = 268;
  const H = 76;
  const max = Math.max(...daily) * 1.12;
  const pts = daily.map((v, i) => [(i / (daily.length - 1)) * W, H - (v / max) * H] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const rows: [string, string][] = [
    ["Make", "Rogue"],
    ["Model", "Monster RM-6"],
    ["Location", floorName(facility, machine.floorId)],
  ];
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[17px] font-extrabold tracking-[-0.02em]" style={{ color: "var(--gym-fg)" }}>
          {machine.name}
        </span>
        <span className="font-body flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold" style={{ background: "#16a34a26", color: "#22c55e" }}>
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
          In service
        </span>
      </div>
      <dl className="font-body mt-4 flex flex-col gap-1.5 text-[12.5px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between">
            <dt style={{ color: "var(--gym-muted)" }}>{k}</dt>
            <dd style={{ color: "var(--gym-fg)" }}>{v}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-5 grid grid-cols-2 gap-3">
        {[
          [`${machine.hours} h`, "last 30 days"],
          [machine.sessions.toLocaleString("en-US"), "sessions"],
        ].map(([big, small]) => (
          <div key={small}>
            <div className="text-[24px] font-black leading-none tracking-[-0.03em]" style={{ color: "var(--gym-fg)" }}>
              {big}
            </div>
            <div className="font-body mt-1 text-[11.5px]" style={{ color: "var(--gym-muted)" }}>
              {small}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-5">
        <PanelTitle>Hours of use</PanelTitle>
        <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 w-full overflow-visible" aria-hidden>
          <defs>
            <linearGradient id="floor-spark" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={accent} stopOpacity="0.28" />
              <stop offset="100%" stopColor={accent} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`${line} L${W} ${H} L0 ${H} Z`} fill="url(#floor-spark)" className="transition-opacity duration-1000" style={{ opacity: live ? 1 : 0, transitionDelay: live ? "1.3s" : "0s" }} />
          <path
            d={line}
            fill="none"
            stroke={accent}
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            pathLength={1}
            strokeDasharray="1"
            style={{ strokeDashoffset: live ? 0 : 1, transition: live ? "stroke-dashoffset 1.6s ease-out 0.6s" : "none" }}
          />
        </svg>
      </div>

      <div className="mt-5">
        <PanelTitle>Tag</PanelTitle>
        <dl className="font-body mt-2 flex flex-col gap-1.5 text-[12.5px]">
          <div className="flex justify-between">
            <dt style={{ color: "var(--gym-muted)" }}>ID</dt>
            <dd style={{ color: "var(--gym-fg)" }}>RP-8AC6</dd>
          </div>
          <div className="flex items-center justify-between">
            <dt style={{ color: "var(--gym-muted)" }}>Battery</dt>
            <dd className="flex items-center gap-2" style={{ color: "var(--gym-fg)" }}>
              <span className="h-[5px] w-10 overflow-hidden rounded-full" style={{ background: "var(--gym-surface-strong)" }}>
                <span className="block h-full w-[78%] rounded-full bg-[#22c55e]" />
              </span>
              78%
            </dd>
          </div>
          <div className="flex justify-between">
            <dt style={{ color: "var(--gym-muted)" }}>Last heard</dt>
            <dd style={{ color: "var(--gym-fg)" }}>11 min ago</dd>
          </div>
        </dl>
      </div>
    </>
  );
}

function StatusPanel({ facility, isDark }: { facility: Facility; isDark: boolean }) {
  const pill = { reported: ["Reported", TONE.out_of_order], in_progress: ["In progress", TONE.open_issue] } as const;
  return (
    <>
      <PanelTitle right="7 open">Maintenance issues</PanelTitle>
      <div className="mt-3 flex flex-col gap-3">
        {facility.issues.map((issue) => {
          const [label, tone] = pill[issue.status];
          const colour = tone[isDark ? "dark" : "light"];
          return (
            <div key={issue.machine} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-[13.5px] font-bold tracking-[-0.01em]" style={{ color: "var(--gym-fg)" }}>
                  {issue.machine}
                </div>
                <div className="font-body truncate text-[11.5px]" style={{ color: "var(--gym-muted)" }}>
                  {issue.ago}
                </div>
              </div>
              <span className="font-body flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold" style={{ background: `${colour}26`, color: colour }}>
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {label}
              </span>
            </div>
          );
        })}
      </div>

      <div className="mt-6">
        <PanelTitle>Tag batteries</PanelTitle>
        <div className="mt-3 flex flex-col gap-3">
          {facility.tagBatteries.map(([name, battery]) => {
            const low = battery < 0.15;
            const colour = low ? TONE.out_of_order[isDark ? "dark" : "light"] : "#22c55e";
            return (
              <div key={name}>
                <div className="flex items-baseline justify-between">
                  <span className="text-[13.5px] font-bold tracking-[-0.01em]" style={{ color: "var(--gym-fg)" }}>
                    {name}
                  </span>
                  <span className="font-body text-[12.5px] tabular-nums" style={{ color: low ? colour : "var(--gym-fg)" }}>
                    {Math.round(battery * 100)}%
                  </span>
                </div>
                <div className="mt-1.5 h-[3px] overflow-hidden rounded-full" style={{ background: "var(--gym-surface-strong)" }}>
                  <div className="h-full rounded-full" style={{ width: `${battery * 100}%`, background: colour }} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
