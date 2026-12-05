import { EVENT_BREAKDOWNS, EVENT_LABELS, type AnalyticsEventName } from "@/lib/analytics/events";

/*
 * Last week on the site, read back from Vercel Web Analytics.
 *
 * Everything comes from Vercel's Web Analytics query API (the same
 * figures the dashboard shows): page views and visitors from the
 * "visits" dataset, the named actions the site counts with track()
 * from the "events" dataset. See
 * https://vercel.com/docs/analytics/web-analytics-api
 *
 * A week here is seven whole UTC days ending yesterday, set beside the
 * seven before it. Run on a Sunday morning, that is Sunday to Saturday.
 */

const API = "https://api.vercel.com/v1/query/web-analytics";
const DAY = 864e5;

export type Totals = { pageviews: number; visitors: number };
export type TrafficRow = { label: string; pageviews: number; visitors: number };
export type EventRow = {
  name: string;
  label: string;
  count: number;
  visitors: number;
  /** The same action the week before, or null if it couldn't be read. */
  previous: number | null;
  breakdown: { label: string; count: number }[];
};
export type WeeklyReport = {
  /** First and last day covered, YYYY-MM-DD, both included. */
  range: { since: string; until: string };
  totals: Totals;
  previous: Totals | null;
  days: { date: string; pageviews: number; visitors: number }[];
  pages: TrafficRow[];
  referrers: TrafficRow[];
  countries: TrafficRow[];
  devices: TrafficRow[];
  /** The named actions, or why they couldn't be read. */
  events: { rows: EventRow[] } | { unavailable: string };
};

export type ReportConfig = {
  token: string;
  /** Project id or name. */
  project: string;
  teamId?: string;
  teamSlug?: string;
};

/** The seven whole UTC days before `now`, and the seven before those. */
export function weekRanges(now: Date) {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const span = (from: number, to: number) => ({
    since: new Date(today + from * DAY).toISOString().slice(0, 10),
    until: new Date(today + to * DAY).toISOString().slice(0, 10),
    // The API takes instants: the first millisecond of the first day to the last of the last.
    sinceMs: today + from * DAY,
    untilMs: today + (to + 1) * DAY - 1,
  });
  return { current: span(-7, -1), previous: span(-14, -8) };
}

class QueryError extends Error {
  status: number;
  constructor(status: number, detail: string) {
    super(`Vercel Web Analytics answered ${status}: ${detail}`);
    this.status = status;
  }
}

type Span = { sinceMs: number; untilMs: number };

async function query<T>(cfg: ReportConfig, path: string, span: Span, params: Record<string, string> = {}): Promise<T> {
  const url = new URL(`${API}/${path}`);
  url.searchParams.set("projectId", cfg.project);
  if (cfg.teamId) url.searchParams.set("teamId", cfg.teamId);
  else if (cfg.teamSlug) url.searchParams.set("slug", cfg.teamSlug);
  url.searchParams.set("since", String(span.sinceMs));
  url.searchParams.set("until", String(span.untilMs));
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url, { headers: { Authorization: `Bearer ${cfg.token}` }, cache: "no-store" });
  if (!res.ok) throw new QueryError(res.status, (await res.text().catch(() => "")).slice(0, 200));
  return ((await res.json()) as { data: T }).data;
}

type Raw = Record<string, unknown>;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown) => (typeof v === "string" ? v : "");

const totals = (cfg: ReportConfig, span: Span) =>
  query<Raw>(cfg, "visits/count", span).then((d): Totals => ({ pageviews: num(d.pageviews), visitors: num(d.visitors) }));

/** Page views split by one property, biggest first. `blank` names the rows with no value. */
const visitsBy = (cfg: ReportConfig, span: Span, by: string, limit: number, blank: string) =>
  query<Raw[]>(cfg, "visits/aggregate", span, { by, limit: String(limit) }).then((rows) =>
    rows
      .map((r): TrafficRow => ({ label: str(r[by]) || blank, pageviews: num(r.pageviews), visitors: num(r.visitors) }))
      .sort((a, b) => b.visitors - a.visitors || b.pageviews - a.pageviews),
  );

const eventCounts = (cfg: ReportConfig, span: Span) =>
  query<Raw[]>(cfg, "events/aggregate", span, { by: "eventName", limit: "50" }).then(
    (rows) => new Map(rows.map((r) => [str(r.eventName), { count: num(r.count), visitors: num(r.visitors) }])),
  );

const COUNTRY = new Intl.DisplayNames(["en"], { type: "region" });
const countryName = (code: string) => {
  try {
    return /^[A-Z]{2}$/.test(code) ? (COUNTRY.of(code) ?? code) : code;
  } catch {
    return code;
  }
};
const DEVICE: Record<string, string> = { desktop: "Computer", mobile: "Phone", tablet: "Tablet" };

async function readEvents(cfg: ReportConfig, current: Span, previous: Span): Promise<WeeklyReport["events"]> {
  let now: Awaited<ReturnType<typeof eventCounts>>;
  try {
    now = await eventCounts(cfg, current);
  } catch (err) {
    // Custom events are part of Vercel's paid plans; without one the visits half still stands.
    const status = err instanceof QueryError ? err.status : 0;
    return {
      unavailable:
        status === 402 || status === 403
          ? "Vercel wouldn't return click data for this project. Custom events are part of the Pro plan."
          : "Click data couldn't be read from Vercel this week.",
    };
  }
  const before = await eventCounts(cfg, previous).catch(() => null);

  // The site's own actions first, in report order; anything else recorded after them.
  const known = Object.keys(EVENT_LABELS) as AnalyticsEventName[];
  const names = [...known.filter((n) => now.has(n)), ...[...now.keys()].filter((n) => !(n in EVENT_LABELS))];
  const rows = await Promise.all(
    names.map(async (name): Promise<EventRow> => {
      const split = EVENT_BREAKDOWNS[name as AnalyticsEventName];
      const breakdown = split
        ? await query<Raw[]>(cfg, "events/aggregate", current, {
            by: `eventData/${split.by}`,
            filter: `eventName eq '${name}'`,
            limit: "8",
          })
            .then((parts) =>
              parts
                .map((p) => ({ label: split.values[str(p.eventData)] ?? (str(p.eventData) || "Other"), count: num(p.count) }))
                .filter((p) => p.count > 0)
                .sort((a, b) => b.count - a.count),
            )
            .catch(() => [])
        : [];
      return {
        name,
        label: EVENT_LABELS[name as AnalyticsEventName] ?? name,
        count: now.get(name)!.count,
        visitors: now.get(name)!.visitors,
        previous: before ? (before.get(name)?.count ?? 0) : null,
        breakdown,
      };
    }),
  );
  return { rows };
}

export async function buildWeeklyReport(cfg: ReportConfig, now = new Date()): Promise<WeeklyReport> {
  const { current, previous } = weekRanges(now);
  const [total, before, daily, pages, referrers, countries, devices, events] = await Promise.all([
    totals(cfg, current),
    totals(cfg, previous).catch(() => null),
    query<Raw[]>(cfg, "visits/aggregate", current, { by: "day", limit: "10" }),
    visitsBy(cfg, current, "requestPath", 8, "/"),
    visitsBy(cfg, current, "referrerHostname", 6, "Direct or unknown"),
    visitsBy(cfg, current, "country", 5, "Unknown"),
    visitsBy(cfg, current, "deviceType", 4, "Unknown"),
    readEvents(cfg, current, previous),
  ]);

  // Every day of the week appears, including the ones nobody visited.
  const byDate = new Map(daily.map((r) => [str(r.timestamp).slice(0, 10), r]));
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(current.sinceMs + i * DAY).toISOString().slice(0, 10);
    const row = byDate.get(date);
    return { date, pageviews: num(row?.pageviews), visitors: num(row?.visitors) };
  });

  return {
    range: { since: current.since, until: current.until },
    totals: total,
    previous: before,
    days,
    pages,
    referrers,
    countries: countries.map((r) => ({ ...r, label: countryName(r.label) })),
    devices: devices.map((r) => ({ ...r, label: DEVICE[r.label] ?? r.label })),
    events,
  };
}

/** A made-up week, for the dev email preview. */
export function sampleWeeklyReport(now = new Date()): WeeklyReport {
  const { current } = weekRanges(now);
  const visitors = [41, 58, 73, 66, 49, 22, 19];
  return {
    range: { since: current.since, until: current.until },
    totals: { pageviews: 612, visitors: 287 },
    previous: { pageviews: 498, visitors: 241 },
    days: visitors.map((v, i) => ({
      date: new Date(current.sinceMs + i * DAY).toISOString().slice(0, 10),
      visitors: v,
      pageviews: Math.round(v * 2.1),
    })),
    pages: [
      { label: "/", pageviews: 301, visitors: 188 },
      { label: "/for-gyms", pageviews: 246, visitors: 121 },
      { label: "/privacy", pageviews: 31, visitors: 24 },
      { label: "/terms", pageviews: 22, visitors: 17 },
    ],
    referrers: [
      { label: "Direct or unknown", pageviews: 268, visitors: 131 },
      { label: "google.com", pageviews: 142, visitors: 71 },
      { label: "linkedin.com", pageviews: 96, visitors: 44 },
      { label: "instagram.com", pageviews: 61, visitors: 29 },
    ],
    countries: [
      { label: "United States", pageviews: 540, visitors: 251 },
      { label: "Canada", pageviews: 38, visitors: 19 },
      { label: "United Kingdom", pageviews: 21, visitors: 11 },
    ],
    devices: [
      { label: "Phone", pageviews: 318, visitors: 162 },
      { label: "Computer", pageviews: 281, visitors: 119 },
      { label: "Tablet", pageviews: 13, visitors: 6 },
    ],
    events: {
      rows: [
        { name: "order_tags_click", label: EVENT_LABELS.order_tags_click, count: 34, visitors: 27, previous: 21, breakdown: [{ label: "Top of the page", count: 15 }, { label: "Tag designer", count: 11 }, { label: "Navigation bar", count: 8 }] },
        { name: "tag_preview", label: EVENT_LABELS.tag_preview, count: 48, visitors: 39, previous: 40, breakdown: [{ label: "Got a tag", count: 41 }, { label: "Site couldn't be read", count: 7 }] },
        { name: "request_gym_submit", label: EVENT_LABELS.request_gym_submit, count: 9, visitors: 9, previous: 12, breakdown: [{ label: "Members", count: 7 }, { label: "Gym staff", count: 2 }] },
        { name: "floor_view_select", label: EVENT_LABELS.floor_view_select, count: 57, visitors: 31, previous: 0, breakdown: [{ label: "Machine profiles", count: 24 }, { label: "Maintenance", count: 19 }, { label: "Usage heat map", count: 14 }] },
        { name: "store_click", label: EVENT_LABELS.store_click, count: 22, visitors: 20, previous: 18, breakdown: [{ label: "App Store", count: 15 }, { label: "Google Play", count: 7 }] },
      ],
    },
  };
}
