import { escapeHtml } from "@/lib/email/templates";
import type { EventRow, TrafficRow, WeeklyReport } from "@/lib/reports/weeklyReport";

/*
 * The Sunday email: last week on the site, at a glance.
 *
 * Built the way the other templates are: inline styles, tables for
 * anything laid out in columns, no flexbox or grid, and a plain-text
 * twin, because that is what mail clients will actually render.
 */

const INK = "#1a0e0d";
const MUTED = "#6b5d58";
const RULE = "rgba(26,14,13,0.09)";
const RED = "#d83a3a";

const n = (v: number) => Math.round(v).toLocaleString("en-US");
const day = (iso: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...opts }).format(new Date(`${iso}T00:00:00Z`));

/** How a figure moved against the week before, in words and a colour. */
function change(now: number, before: number | null): { text: string; colour: string } | null {
  if (before === null) return null;
  if (before === 0) return now === 0 ? null : { text: "new this week", colour: "#22973f" };
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return { text: "same as the week before", colour: MUTED };
  return { text: `${pct > 0 ? "up" : "down"} ${Math.abs(pct)}% on the week before`, colour: pct > 0 ? "#22973f" : "#cf2f3d" };
}

const heading = (text: string) =>
  `<h2 style="margin:32px 0 10px;font-size:12px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${MUTED};">${escapeHtml(text)}</h2>`;

function headline(label: string, value: number, before: number | null) {
  const c = change(value, before);
  return `
      <td width="50%" valign="top" style="padding:0;">
        <div style="font-size:13px;color:${MUTED};">${label}</div>
        <div style="font-size:38px;font-weight:800;line-height:1.1;letter-spacing:-0.02em;color:${INK};">${n(value)}</div>
        ${c ? `<div style="font-size:13px;color:${c.colour};">${c.text}</div>` : ""}
      </td>`;
}

/** Seven columns, one a day, as tall as that day's share of the busiest. */
function dailyBars(days: WeeklyReport["days"]) {
  const max = Math.max(1, ...days.map((d) => d.visitors));
  const cells = days
    .map((d) => {
      const h = Math.max(2, Math.round((d.visitors / max) * 64));
      return `
        <td width="14%" valign="bottom" align="center" style="padding:0 3px;">
          <div style="font-size:12px;color:${INK};padding-bottom:4px;">${n(d.visitors)}</div>
          <div style="height:${h}px;background:${RED};border-radius:3px 3px 0 0;font-size:0;line-height:0;">&nbsp;</div>
          <div style="font-size:11px;color:${MUTED};padding-top:5px;border-top:1px solid ${RULE};">${day(d.date, { weekday: "short" })}</div>
        </td>`;
    })
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;"><tr>${cells}</tr></table>`;
}

function trafficTable(rows: TrafficRow[], empty: string) {
  if (!rows.length) return `<p style="margin:0;font-size:14px;color:${MUTED};">${empty}</p>`;
  const body = rows
    .map(
      (r) => `
        <tr>
          <td style="padding:7px 0;border-bottom:1px solid ${RULE};font-size:14px;color:${INK};word-break:break-all;">${escapeHtml(r.label)}</td>
          <td align="right" style="padding:7px 0 7px 12px;border-bottom:1px solid ${RULE};font-size:14px;color:${INK};white-space:nowrap;">${n(r.visitors)}</td>
          <td align="right" style="padding:7px 0 7px 12px;border-bottom:1px solid ${RULE};font-size:14px;color:${MUTED};white-space:nowrap;">${n(r.pageviews)}</td>
        </tr>`,
    )
    .join("");
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
      <tr>
        <td style="font-size:11px;color:${MUTED};padding-bottom:2px;">&nbsp;</td>
        <td align="right" style="font-size:11px;color:${MUTED};padding:0 0 2px 12px;">Visitors</td>
        <td align="right" style="font-size:11px;color:${MUTED};padding:0 0 2px 12px;">Views</td>
      </tr>${body}
    </table>`;
}

function eventsTable(rows: EventRow[]) {
  const body = rows
    .map((e) => {
      const c = change(e.count, e.previous);
      const parts = e.breakdown.map((b) => `${escapeHtml(b.label)} ${n(b.count)}`).join(" &nbsp;·&nbsp; ");
      return `
        <tr>
          <td style="padding:9px 0;border-bottom:1px solid ${RULE};">
            <div style="font-size:14px;color:${INK};">${escapeHtml(e.label)}</div>
            ${parts ? `<div style="font-size:12px;color:${MUTED};padding-top:2px;">${parts}</div>` : ""}
          </td>
          <td align="right" valign="top" style="padding:9px 0 9px 12px;border-bottom:1px solid ${RULE};white-space:nowrap;">
            <div style="font-size:14px;font-weight:700;color:${INK};">${n(e.count)}</div>
            ${c ? `<div style="font-size:11px;color:${c.colour};">${c.text.replace(" on the week before", "")}</div>` : ""}
          </td>
        </tr>`;
    })
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${body}</table>`;
}

export function weeklyReportTemplate(r: WeeklyReport, opts: { logoUrl?: string; analyticsUrl?: string } = {}) {
  const span = `${day(r.range.since, { month: "short", day: "numeric" })} to ${day(r.range.until, { month: "short", day: "numeric" })}`;
  const moved = change(r.totals.visitors, r.previous?.visitors ?? null);
  const subject = `Redprint site: ${n(r.totals.visitors)} visitors last week${moved && moved.text.includes("%") ? ` (${moved.text.replace(" on the week before", "")})` : ""}`;

  const events =
    "unavailable" in r.events
      ? `<p style="margin:0;font-size:14px;color:${MUTED};">${escapeHtml(r.events.unavailable)}</p>`
      : r.events.rows.length
        ? eventsTable(r.events.rows)
        : `<p style="margin:0;font-size:14px;color:${MUTED};">Nobody took a tracked action this week.</p>`;

  const header = opts.logoUrl
    ? `
    <div style="background:#1a0e0d;border-top-left-radius:14px;border-top-right-radius:14px;padding:22px 32px;text-align:left;">
      <img src="${opts.logoUrl}" alt="Redprint" width="160" height="32" style="display:block;border:0;outline:none;text-decoration:none;height:32px;width:160px;" />
    </div>`
    : "";

  const html = `
<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f5f1ee;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;color:${INK};line-height:1.5;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:14px;border:1px solid rgba(0,0,0,0.06);overflow:hidden;">
    ${header}
    <div style="padding:32px;">
      <h1 style="margin:0;font-size:22px;font-weight:700;">Last week on the site</h1>
      <p style="margin:4px 0 24px;font-size:14px;color:${MUTED};">${span}</p>

      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;"><tr>
        ${headline("Visitors", r.totals.visitors, r.previous?.visitors ?? null)}
        ${headline("Page views", r.totals.pageviews, r.previous?.pageviews ?? null)}
      </tr></table>

      ${heading("Visitors by day")}
      ${dailyBars(r.days)}

      ${heading("What people did")}
      ${events}

      ${heading("Pages")}
      ${trafficTable(r.pages, "No page views this week.")}

      ${heading("Where they came from")}
      ${trafficTable(r.referrers, "No visits this week.")}

      ${heading("Devices")}
      ${trafficTable(r.devices, "No visits this week.")}

      ${heading("Countries")}
      ${trafficTable(r.countries, "No visits this week.")}

      ${opts.analyticsUrl ? `<p style="margin:28px 0 0;font-size:14px;"><a href="${opts.analyticsUrl}" style="color:${RED};font-weight:600;text-decoration:none;">Open the full dashboard &rarr;</a></p>` : ""}
    </div>
  </div>
  <p style="max-width:560px;margin:16px auto 0;font-size:12px;color:${MUTED};text-align:center;">
    Sent every Sunday. Figures are from Vercel Web Analytics for the live site; days are counted in UTC.
  </p>
</body>
</html>`;

  const list = (rows: TrafficRow[]) => rows.map((x) => `  ${x.label}: ${n(x.visitors)} visitors, ${n(x.pageviews)} views`).join("\n") || "  (none)";
  const text = [
    `Last week on the site (${span})`,
    ``,
    `Visitors: ${n(r.totals.visitors)}${moved ? `, ${moved.text}` : ""}`,
    `Page views: ${n(r.totals.pageviews)}`,
    ``,
    `By day: ${r.days.map((d) => `${day(d.date, { weekday: "short" })} ${n(d.visitors)}`).join(", ")}`,
    ``,
    `What people did:`,
    "unavailable" in r.events
      ? `  ${r.events.unavailable}`
      : r.events.rows.map((e) => `  ${e.label}: ${n(e.count)}${e.breakdown.length ? ` (${e.breakdown.map((b) => `${b.label} ${n(b.count)}`).join(", ")})` : ""}`).join("\n") || "  Nobody took a tracked action this week.",
    ``,
    `Pages:`,
    list(r.pages),
    ``,
    `Where they came from:`,
    list(r.referrers),
    ``,
    `Devices:`,
    list(r.devices),
    ``,
    `Countries:`,
    list(r.countries),
  ].join("\n");

  return { subject, html, text };
}
