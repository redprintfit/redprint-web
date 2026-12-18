"use client";

import { useEffect, useRef, useState } from "react";
import { Callout } from "@/components/gyms/FloorShowcase";
import { Reveal } from "@/components/gyms/GymUI";
import { PhoneFrame } from "@/components/phone/PhoneFrame";
import { Grain } from "@/components/effects/Grain";
import { cn } from "@/lib/utils";
import { useTheme } from "@/lib/useTheme";
import { forGyms } from "@/lib/content/for-gyms";
import { orgTagDesignById } from "@/lib/gyms/orgTag";
import type { Story, StoryFrame } from "@/components/gyms/story/stage";

/*
 * "How it works": the floor showcase's sibling. One machine, one loop of
 * three steps: the tag goes on, a phone taps it and plays the trainer's
 * video, and the tag senses someone using the machine.
 *
 * The 3D stage (components/gyms/story) is its own chunk, fetched when the
 * section nears the viewport and stopped whenever it is off screen. The
 * phone's screen is HTML, so its type stays sharp: every frame the stage
 * says where the 3D phone's front face is, and the screen is laid onto it
 * with a matrix. That and the callouts are written straight to the DOM;
 * React only re-renders when the story reaches a new moment.
 */

const { heading, steps, recording } = forGyms.how;
const DESIGN = orgTagDesignById("swarthmore");
const MACHINE = "Leg Extension 2";
// PhoneFrame's own layout size, which the matrix scales.
const PHONE = { w: 260, h: (260 * 19.5) / 9 };

/** What the page reacts to: the step, and the moments within it. */
type Moment = { step: number; landed: boolean; tapped: boolean; watching: boolean; sensed: boolean };
const START: Moment = { step: 0, landed: false, tapped: false, watching: false, sensed: false };

export function HowItWorks() {
  const isDark = useTheme() === "dark";
  const accent = isDark ? "#ff3b34" : "#e4231c";
  const [now, setNow] = useState<Moment>(START);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const phoneRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<HTMLSpanElement>(null);
  const bars = useRef<(HTMLElement | null)[]>([]);
  const storyRef = useRef<Story | null>(null);
  const recordingRef = useRef<HTMLVideoElement>(null);
  const playingRef = useRef(false);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const layer = layerRef.current;
    if (!wrap || !canvas || !layer) return undefined;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let story: Story | null = null;
    let cancelled = false;
    let onScreen = false;
    let seen = JSON.stringify(START);
    let stageW = canvas.clientWidth;
    const labels = [...layer.querySelectorAll<HTMLElement>("[data-anchor]")];

    const load = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        load.disconnect();
        import("@/components/gyms/story/stage").then(({ createStory, STORY_SCENES, CUE }) => {
          if (cancelled) return;
          const onFrame = ({ scene, t, length, veil, tag, phone }: StoryFrame) => {
            const step = STORY_SCENES.indexOf(scene);
            layer.style.opacity = canvas.style.opacity = String(veil);

            const el = phoneRef.current;
            if (el) {
              el.style.visibility = phone ? "visible" : "hidden";
              if (phone) {
                const [[x, y], [rx, ry], [dx, dy]] = phone;
                const m = [(rx - x) / PHONE.w, (ry - y) / PHONE.w, (dx - x) / PHONE.h, (dy - y) / PHONE.h, x, y];
                el.style.transform = `matrix(${m.map((v) => v.toFixed(4)).join(",")})`;
              }
            }
            // The note stands off the phone's right edge, a third of the way down, and stays inside the stage.
            const note = noteRef.current;
            if (note && phone) {
              const [[x, y], [rx, ry], [dx, dy]] = phone;
              const room = stageW - 8 - note.offsetWidth;
              note.style.transform = `translate3d(${Math.min(rx + (dx - x) * 0.3, room).toFixed(1)}px, ${(ry + (dy - y) * 0.3).toFixed(1)}px, 0)`;
            }
            labels.forEach((label) => {
              label.style.transform = `translate3d(${tag[0].toFixed(1)}px, ${tag[1].toFixed(1)}px, 0)`;
              // The dot stays on the tag; the card slides sideways to stay inside the stage.
              const half = (label.querySelector<HTMLElement>("[data-card]")?.offsetWidth ?? 0) / 2;
              label.style.setProperty("--dx", `${(Math.min(stageW - half - 10, Math.max(half + 10, tag[0])) - tag[0]).toFixed(1)}px`);
            });
            if (timerRef.current) timerRef.current.textContent = `0:${String(Math.max(0, Math.floor(t - CUE.sensed))).padStart(2, "0")}`;
            // The recording runs on its own clock: pull it back into step if the two drift, as they do on a slow machine.
            const video = recordingRef.current;
            const at = t - CUE.tapped;
            if (video && scene === "tap" && !video.paused && !video.seeking && Math.abs(video.currentTime - at) > 0.5) video.currentTime = Math.max(0, at);
            bars.current.forEach((bar, i) => {
              if (bar) bar.style.transform = `scaleX(${i !== step ? 0 : reducedMotion ? 1 : (t / length).toFixed(4)})`;
            });

            const moment: Moment = {
              step,
              landed: scene === "place" && t > CUE.landed,
              tapped: (scene === "tap" && t > CUE.tapped) || scene === "sense",
              watching: scene === "tap" && t > CUE.tapped + recording.trainerAt,
              sensed: scene === "sense" && t > CUE.sensed,
            };
            const key = JSON.stringify(moment);
            if (key !== seen) {
              seen = key;
              setNow(moment);
            }
            if (!reducedMotion && veil === 1 && t >= length) story?.go(STORY_SCENES[(step + 1) % STORY_SCENES.length]);
          };
          const light = document.documentElement.getAttribute("data-theme") === "light";
          story = createStory({
            canvas,
            design: DESIGN,
            isDark: !light,
            accent: light ? "#e4231c" : "#ff3b34",
            reducedMotion,
            onFrame,
            onReady: () => setReady(true),
            onFail: () => setFailed(true),
          });
          storyRef.current = story;
          // The recording may have loaded before this, even before React was listening; if not, onLoadedMetadata follows.
          if (recordingRef.current?.duration) story?.setWatch(recordingRef.current.duration);
          if (recordingRef.current) recordingRef.current.preload = "auto"; // close enough now to fetch all of it
          story?.setRunning(onScreen);
          if (process.env.NODE_ENV !== "production") (window as unknown as { __story?: Story | null }).__story = story;
        });
      },
      { rootMargin: "700px 0px" },
    );
    load.observe(wrap);

    const play = new IntersectionObserver(
      (entries) => {
        onScreen = entries.some((e) => e.isIntersecting);
        story?.setRunning(onScreen);
        // Off screen the story stands still, and the recording with it.
        const video = recordingRef.current;
        if (!onScreen) video?.pause();
        else if (playingRef.current) video?.play().catch(() => {});
      },
      { threshold: 0.05 },
    );
    play.observe(wrap);

    const resize = new ResizeObserver(() => {
      stageW = canvas.clientWidth;
      story?.resize();
    });
    resize.observe(canvas);

    return () => {
      cancelled = true;
      load.disconnect();
      play.disconnect();
      resize.disconnect();
      story?.dispose();
      storyRef.current = null;
    };
  }, []);

  useEffect(() => {
    storyRef.current?.setTheme(isDark, accent);
  }, [isDark, accent]);

  // The recording plays from its start at every tap.
  const playing = now.step === 1 && now.tapped;
  useEffect(() => {
    const video = recordingRef.current;
    if (!video || !playing) return undefined;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    playingRef.current = true;
    video.currentTime = 0;
    video.play().catch(() => {}); // refused (low power mode): its first frame stays up
    return () => {
      playingRef.current = false;
      video.pause();
    };
  }, [playing]);

  return (
    <section
      id="how-it-works"
      // The floor section's surface carried on: black or white under a still grain.
      className="relative overflow-hidden bg-black px-6 py-24 light:bg-white sm:px-10 md:py-28"
      style={{ borderBottom: "1px solid var(--gym-border)" }}
    >
      <Grain position="absolute" zIndex={0} opacity={0.1} blendMode={isDark ? "screen" : "multiply"} isStatic />
      <div className="relative z-10 mx-auto max-w-[1240px]">
        <Reveal className="mx-auto max-w-[760px] text-center">
          <h2
            className="text-[2.1rem] font-black leading-[1.05] tracking-tight sm:text-[2.75rem]"
            style={{ fontWeight: 900, color: "var(--gym-fg)" }}
          >
            {heading}
          </h2>
        </Reveal>

        <Reveal delay={0.08} className="mt-12">
          <div
            ref={wrapRef}
            className={cn("relative h-[440px] overflow-hidden rounded-3xl bg-[#060606] light:bg-white sm:h-[560px] lg:h-[660px]", failed && "hidden")}
            style={{ border: "1px solid var(--gym-border)" }}
          >
            <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" style={{ opacity: 0 }} aria-hidden />

            <div ref={layerRef} className="pointer-events-none absolute inset-0 overflow-hidden" style={{ opacity: 0 }} aria-hidden>
              <Callout anchor="placed" show={now.landed} delay={0.25} eyebrow="Tag linked" tone={accent} title={MACHINE} value="RP-3F1D" />
              <Callout
                anchor="sensed"
                show={now.sensed}
                delay={0.35}
                eyebrow="Motion detected"
                tone={isDark ? "#9fc1ff" : "#26282d"}
                title={MACHINE}
                value={
                  <>
                    In use · <span ref={timerRef}>0:00</span>
                  </>
                }
              />
              {/* Beside the phone once the trainer is on it: a dot on its edge, a line out, the note. */}
              <div ref={noteRef} className="absolute left-0 top-0 flex -translate-y-1/2 items-center will-change-transform" style={{ zIndex: 1 }}>
                <div
                  className="flex items-center transition-[opacity,transform] duration-500 ease-out"
                  style={{ opacity: now.watching ? 1 : 0, transform: now.watching ? "none" : "translateX(-8px)", transitionDelay: now.watching ? "0.2s" : "0s" }}
                >
                  <span className="-ml-[10px] h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: accent, boxShadow: `0 0 0 4px ${accent}33` }} />
                  <span className="h-px w-[14px] shrink-0 sm:w-[34px]" style={{ background: accent, opacity: 0.7 }} />
                  <div
                    className="whitespace-nowrap rounded-xl bg-black/75 px-2.5 py-1.5 text-[12px] font-extrabold tracking-[-0.01em] backdrop-blur-md light:bg-white/90 sm:px-3 sm:py-2 sm:text-[13px]"
                    style={{ border: "1px solid var(--gym-border)", color: "var(--gym-fg)" }}
                  >
                    {recording.note}
                  </div>
                </div>
              </div>
              {/* The phone's front face, laid over the 3D phone. */}
              <div ref={phoneRef} className="absolute left-0 top-0" style={{ width: PHONE.w, height: PHONE.h, transformOrigin: "0 0", visibility: "hidden" }}>
                <PhoneFrame shadowless variant="light" screenBg="bg-black" bare={now.tapped}>
                  <TapScreen show={!now.tapped} />
                  <video
                    ref={recordingRef}
                    src={recording.src}
                    poster={recording.poster}
                    muted
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={(e) => storyRef.current?.setWatch(e.currentTarget.duration)}
                    className={cn(FADE, "h-full w-full object-cover", now.tapped ? "opacity-100" : "opacity-0")}
                  />
                </PhoneFrame>
              </div>
            </div>

            <div
              className={cn(
                "font-body pointer-events-none absolute inset-0 flex items-center justify-center text-[12px] uppercase tracking-[0.18em] transition-opacity duration-700",
                ready ? "opacity-0" : "opacity-100",
              )}
              style={{ color: "var(--gym-muted)" }}
            >
              <span className="animate-pulse">Setting up the machine</span>
            </div>
          </div>

          {/* The three steps. Each fills as it plays; any can be picked. If 3D is unavailable they stand alone. */}
          <div className="mt-6 grid grid-cols-3 gap-3 sm:gap-6" role="tablist" aria-label="How it works, step by step">
            {steps.map((s, i) => {
              const on = failed || now.step === i;
              return (
                <button key={s.id} type="button" role="tab" aria-selected={on} disabled={failed} onClick={() => storyRef.current?.go(s.id)} className="group text-left">
                  <div className="h-[2px] w-full overflow-hidden rounded-full" style={{ background: "var(--gym-border)" }}>
                    <div
                      ref={(el) => {
                        bars.current[i] = el;
                      }}
                      className="h-full w-full origin-left"
                      style={{ background: "var(--gym-accent)", transform: "scaleX(0)" }}
                    />
                  </div>
                  <div
                    className="font-body mt-3 text-[11px] font-semibold uppercase tracking-[0.16em] tabular-nums"
                    style={{ color: on ? "var(--gym-accent)" : "var(--gym-muted)" }}
                  >
                    <span className="hidden sm:inline">Step </span>
                    {i + 1}
                  </div>
                  <div
                    className="mt-1 text-[15px] font-extrabold leading-tight tracking-[-0.02em] transition-colors sm:text-[18px]"
                    style={{ color: on ? "var(--gym-fg)" : "var(--gym-muted)" }}
                  >
                    {s.label}
                  </div>
                  <p className={cn("font-body mt-1.5 text-[13.5px] leading-relaxed sm:block", !failed && "hidden")} style={{ color: "var(--gym-muted)" }}>
                    {s.description}
                  </p>
                </button>
              );
            })}
          </div>
          {/* Three columns leave no room for the descriptions on a phone: there, the current step's goes underneath. */}
          <p className={cn("font-body mt-4 min-h-[4.2em] text-[14px] leading-relaxed sm:hidden", failed && "hidden")} style={{ color: "var(--gym-muted)" }}>
            {steps[now.step].description}
          </p>
        </Reveal>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* What is on the phone                                                */
/* ------------------------------------------------------------------ */

const FADE = "absolute inset-0 transition-opacity duration-500";

/** On the way to the tag: the app's own mark on its own red. */
function TapScreen({ show }: { show: boolean }) {
  return (
    <div className={cn(FADE, "flex items-center justify-center bg-[var(--color-brand-red)]", show ? "opacity-100" : "opacity-0")}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logos/redprint-emblem.png" alt="" className="h-[92px] w-[92px] object-contain" />
    </div>
  );
}
