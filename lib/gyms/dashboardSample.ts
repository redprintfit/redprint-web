import type { Org } from "@/lib/content/orgs";

/*
 * Sample analytics for the hero's dashboard, one set per partner.
 *
 * Every number here is made up. It is generated from the org's id with
 * a fixed seed, so a given gym always shows the same figures and the
 * server and the browser agree on them. Nothing is a partner's real
 * data.
 *
 * What IS real is each org's profile below: its full name, whether it
 * is a college (colleges break members down by class level, clubs by
 * age), and its second brand colour. Those come from the iOS app's
 * GymOrganization list (`name`, `isCollege`, `brandingColors[1]`), the
 * same source `orgs.ts` takes the primary colours from.
 */

type Profile = { fullName: string; college: boolean; secondary?: string };

const PROFILES: Record<string, Profile> = {
  marist: { fullName: "Marist College", college: true },
  waverley_oaks: { fullName: "Waverley Oaks Athletic Club", college: false, secondary: "#f58821" },
  az_western: { fullName: "Arizona Western College", college: true, secondary: "#ba2131" },
  champlain_college: { fullName: "Champlain College", college: true, secondary: "#286650" },
  csun: { fullName: "Cal State Northridge", college: true },
  gym_it: { fullName: "GymIt", college: false, secondary: "#2c86bd" },
  niagara: { fullName: "Niagara University", college: true, secondary: "#33125e" },
  pepperdine: { fullName: "Pepperdine University", college: true, secondary: "#1e2859" },
  suny_buffalo: { fullName: "University at Buffalo", college: true, secondary: "#3d5aa8" },
  suny_oswego: { fullName: "SUNY Oswego", college: true, secondary: "#fcc31a" },
  swarthmore: { fullName: "Swarthmore College", college: true },
  umsl: { fullName: "University of Missouri-St. Louis", college: true, secondary: "#66001d" },
  ut_dallas: { fullName: "University of Texas at Dallas", college: true, secondary: "#00884b" },
  ymca_middlesex: { fullName: "Middlesex YMCA", college: false, secondary: "#852f8b" },
};

export type DashData = {
  fullName: string;
  /** The org's second brand colour, when it has one. */
  secondary: string | null;
  /** What members are broken down by: class level or age. */
  groupLabel: string;
  /** Members, workouts tracked, video views, app visits. `spark` is 12 points, 0..1. */
  stats: { value: number; delta: number; spark: number[] }[];
  /** Members by group, in a fixed order. */
  groups: { label: string; count: number }[];
  /** Workouts this month by group, busiest first. */
  engagement: { label: string; count: number }[];
  /** Share of work per muscle group (see RADAR_AXES), this month and last. 0..1. */
  radar: number[];
  radarPrev: number[];
  /** Percentages. */
  upper: number;
  lower: number;
  core: number;
  push: number;
  videos: { title: string; trainer: string; views: number }[];
};

export const RADAR_AXES = ["Abs", "Back", "Biceps", "Chest", "Legs", "Shoulders", "Triceps"];

const CLASS_LEVELS: [string, number][] = [
  ["Freshman", 0.24],
  ["Sophomore", 0.2],
  ["Junior", 0.17],
  ["Senior", 0.15],
  ["Graduate", 0.1],
  ["Faculty/Staff", 0.08],
  ["Other", 0.06],
];
const AGE_GROUPS: [string, number][] = [
  ["18 to 24", 0.17],
  ["25 to 34", 0.27],
  ["35 to 44", 0.22],
  ["45 to 54", 0.15],
  ["55 to 64", 0.1],
  ["65 and up", 0.06],
  ["Under 18", 0.03],
];
const VIDEO_TITLES = [
  "Cable Lat Pulldown",
  "Barbell Back Squat",
  "Seated Leg Press",
  "Diverging Seated Row",
  "Glute Drive",
  "Incline Chest Press",
  "Assisted Pull-up",
  "Hack Squat",
  "Cable Crossover Fly",
  "Leg Extension",
];
const TRAINERS = ["Coach Maya R.", "Coach Devon T.", "Coach Priya S.", "Coach Luis M.", "Coach Hannah K.", "Coach Andre W."];

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

const cache = new Map<string, DashData>();

export function dashboardFor(org: Org): DashData {
  const hit = cache.get(org.id);
  if (hit) return hit;

  const profile = PROFILES[org.id] ?? { fullName: org.name, college: true };
  const rand = seeded(hash(org.id));
  const between = (a: number, b: number) => a + (b - a) * rand();

  const members = Math.round(profile.college ? between(640, 2350) : between(360, 980));
  const workouts = Math.round(members * between(1.6, 3.4));
  const views = Math.round(members * between(0.35, 0.9));
  const visits = Math.round(members * between(4, 8));
  // Healthy month over month, with video views allowed to slip now and then.
  const deltas = [
    Math.round(members * between(0.03, 0.08)),
    Math.round(workouts * between(0.06, 0.22)),
    Math.round(views * between(-0.07, 0.24)),
    Math.round(visits * between(0.05, 0.2)),
  ];
  const spark = (rising: boolean) => {
    const raw = Array.from({ length: 12 }, (_, i) => {
      const trend = rising ? i / 11 : 0.75 - 0.35 * Math.max(0, (i - 7) / 4);
      return 0.12 + 0.7 * trend ** 1.6 + between(-0.07, 0.07);
    });
    const lo = Math.min(...raw);
    const hi = Math.max(...raw);
    return raw.map((v) => (v - lo) / (hi - lo));
  };
  const stats = [members, workouts, views, visits].map((value, i) => ({ value, delta: deltas[i], spark: spark(deltas[i] >= 0) }));

  // Members by group: the typical split, nudged, made to add up exactly.
  const base = profile.college ? CLASS_LEVELS : AGE_GROUPS;
  const weights = base.map(([, w]) => w * between(0.75, 1.3));
  const total = weights.reduce((a, b) => a + b, 0);
  const groups = base.map(([label], i) => ({ label, count: Math.round((weights[i] / total) * members) }));
  groups[0].count += members - groups.reduce((a, g) => a + g.count, 0);

  const engagement = groups
    .map((g) => ({ label: g.label, count: Math.round((g.count / members) * workouts * between(0.55, 1.45)) }))
    .sort((a, b) => b.count - a.count);

  const radar = RADAR_AXES.map(() => between(0.38, 0.95));
  const radarPrev = radar.map((v) => Math.min(0.98, Math.max(0.25, v * between(0.7, 1.12))));

  const upper = Math.round(between(40, 54));
  const lower = Math.round(between(28, 40));
  const push = Math.round(between(42, 58));

  const titles = [...VIDEO_TITLES];
  const pick = <T,>(list: T[]) => list.splice(Math.floor(rand() * list.length), 1)[0];
  const trainers = [...TRAINERS];
  let top = Math.round(between(180, 460));
  const videos = Array.from({ length: 3 }, () => {
    const v = { title: pick(titles), trainer: pick(trainers), views: top };
    top = Math.round(top * between(0.5, 0.8));
    return v;
  });

  const data: DashData = {
    fullName: profile.fullName,
    secondary: profile.secondary ?? null,
    groupLabel: profile.college ? "Class Level" : "Age Group",
    stats,
    groups,
    engagement,
    radar,
    radarPrev,
    upper,
    lower,
    core: 100 - upper - lower,
    push,
    videos,
  };
  cache.set(org.id, data);
  return data;
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/**
 * Part-way from one org's figures to another's: every number in
 * between, every label the old one until half way and the new one
 * after (the panel fades text out and back in across that point).
 */
export function mixDash(a: DashData, b: DashData, k: number): DashData {
  if (k <= 0 || a === b) return a;
  if (k >= 1) return b;
  const s = k < 0.5 ? a : b;
  return {
    fullName: s.fullName,
    secondary: s.secondary,
    groupLabel: s.groupLabel,
    stats: a.stats.map((x, i) => ({
      value: lerp(x.value, b.stats[i].value, k),
      delta: lerp(x.delta, b.stats[i].delta, k),
      spark: x.spark.map((v, j) => lerp(v, b.stats[i].spark[j], k)),
    })),
    groups: a.groups.map((g, i) => ({ label: s.groups[i].label, count: lerp(g.count, b.groups[i].count, k) })),
    engagement: a.engagement.map((g, i) => ({ label: s.engagement[i].label, count: lerp(g.count, b.engagement[i].count, k) })),
    radar: a.radar.map((v, i) => lerp(v, b.radar[i], k)),
    radarPrev: a.radarPrev.map((v, i) => lerp(v, b.radarPrev[i], k)),
    upper: lerp(a.upper, b.upper, k),
    lower: lerp(a.lower, b.lower, k),
    core: lerp(a.core, b.core, k),
    push: lerp(a.push, b.push, k),
    videos: a.videos.map((v, i) => ({ title: s.videos[i].title, trainer: s.videos[i].trainer, views: lerp(v.views, b.videos[i].views, k) })),
  };
}
