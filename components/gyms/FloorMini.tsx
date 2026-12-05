"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BusiestPanel, Callout, topOf } from "@/components/gyms/FloorShowcase";
import { cn } from "@/lib/utils";
import { useTheme } from "@/lib/useTheme";
import { buildSampleFacility } from "@/lib/gyms/facility/sample";
import { RAMP } from "@/lib/gyms/facility/heat";
import type { Projector, Stage } from "@/components/gyms/facility/stage";

/*
 * The floor's usage heat map at card size, for the features grid: the
 * same 3D stage the showcase runs, held on its heat shot, with the
 * busiest and the idlest machine called out.
 *
 * It shares the showcase's models (the stage keeps one parsed copy per
 * page), is only built once the card is close to the viewport, and only
 * draws while the card is on screen. Without WebGL it shows the busiest
 * machines as a list instead.
 */
export function FloorMini({ className }: { className?: string }) {
  const facility = useMemo(() => buildSampleFacility(), []);
  const busiest = facility.byName.get("Power Rack 3")!;
  const idlest = facility.byName.get("Chest Press 3")!;
  const isDark = useTheme() === "dark";
  const accent = isDark ? "#ff3b34" : "#e4231c";

  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<Stage | null>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return undefined;
    let stage: Stage | null = null;
    let cancelled = false;
    let onScreen = false;

    const anchors = [
      { el: wrap.querySelector<HTMLElement>('[data-anchor="mini:hot"]'), at: topOf(facility, busiest) },
      { el: wrap.querySelector<HTMLElement>('[data-anchor="mini:cold"]'), at: topOf(facility, idlest) },
    ];
    const halves = new Map<HTMLElement, number>();
    let width = canvas.clientWidth;
    const place = (project: Projector) => {
      anchors.forEach(({ el, at }) => {
        if (!el) return;
        const [x, y] = project(...at);
        el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
        // The dot stays on the machine; the card slides sideways to stay inside.
        let half = halves.get(el);
        if (half === undefined) {
          half = (el.querySelector<HTMLElement>("[data-card]")?.offsetWidth ?? 0) / 2;
          halves.set(el, half);
        }
        el.style.setProperty("--dx", `${(Math.min(width - half - 6, Math.max(half + 6, x)) - x).toFixed(1)}px`);
      });
    };

    const load = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        load.disconnect();
        import("@/components/gyms/facility/stage").then(({ createStage }) => {
          if (cancelled) return;
          const light = document.documentElement.getAttribute("data-theme") === "light";
          stage = createStage({
            canvas,
            facility,
            focus: busiest,
            isDark: !light,
            accent: light ? "#e4231c" : "#ff3b34",
            reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
            // Room below for the key. Both callouts sit on the lower floor, so
            // they rise over the model itself and need no room above it.
            inset: () => ({ l: 10, r: 10, t: 14, b: 26 }),
            onFrame: place,
            onReady: () => setReady(true),
            onFail: () => setFailed(true),
          });
          stageRef.current = stage;
          if (!stage) return;
          stage.setScene("heat", true);
          stage.setRunning(onScreen);
          if (process.env.NODE_ENV !== "production") {
            (window as unknown as { __floorMini?: Stage }).__floorMini = stage;
          }
        });
      },
      { rootMargin: "500px 0px" },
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
      width = canvas.clientWidth;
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
  }, [facility, busiest, idlest]);

  useEffect(() => {
    stageRef.current?.setTheme(isDark, accent);
  }, [isDark, accent]);

  if (failed) {
    return (
      <div className={cn("w-full max-w-[340px]", className)}>
        <BusiestPanel facility={facility} live />
      </div>
    );
  }

  return (
    <div ref={wrapRef} className={cn("relative h-full w-full", className)} aria-hidden>
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <div className="pointer-events-none absolute inset-0">
        <Callout anchor="mini:hot" show={ready} delay={2.4} eyebrow="Busiest" tone={RAMP[2]} title={busiest.name} value={`${busiest.hours} h`} stem={30} />
        <Callout anchor="mini:cold" show={ready} delay={2.9} eyebrow="Idle" tone={RAMP[0]} title={idlest.name} value={`${idlest.hours} h`} stem={30} />
      </div>
      <div
        className={cn(
          "font-body pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center gap-3 whitespace-nowrap text-[10.5px] font-medium transition-opacity duration-700",
          ready ? "opacity-100" : "opacity-0",
        )}
        style={{ color: "var(--gym-muted)" }}
      >
        <span>Less used</span>
        <span className="h-1.5 w-24 rounded-full" style={{ background: `linear-gradient(90deg, ${RAMP.join(", ")})` }} />
        <span>Most used</span>
      </div>
    </div>
  );
}
