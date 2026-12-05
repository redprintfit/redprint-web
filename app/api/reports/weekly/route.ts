import { NextResponse } from "next/server";
import { Resend } from "resend";
import { weeklyReportTemplate } from "@/lib/email/weeklyReport";
import { buildWeeklyReport } from "@/lib/reports/weeklyReport";

/**
 * GET /api/reports/weekly
 *
 * Reads the last seven days of Vercel Web Analytics and emails a summary.
 * Run every Sunday morning by the "weekly-report" schedule in vercel.json;
 * it can also be run by hand from the project's Schedules page.
 *
 * The URL is public, so it only answers a request carrying the schedule's
 * secret: Vercel sends `Authorization: Bearer <CRON_SECRET>` with each run.
 * Add `?dry=1` to get the email's HTML back instead of sending it.
 *
 * Required env vars (Vercel project settings, Production):
 *   - CRON_SECRET              Any long random string. Vercel attaches it to scheduled runs.
 *   - VERCEL_ANALYTICS_TOKEN   A Vercel access token that can read this project.
 *   - RESEND_API_KEY           As for the other emails.
 *   - REQUEST_GYM_FROM_EMAIL   Verified sender, as for the other emails.
 *   - WEEKLY_REPORT_EMAIL      Who gets the report. Falls back to REQUEST_GYM_FOUNDER_EMAIL.
 *
 * Optional:
 *   - VERCEL_TEAM_SLUG         The team that owns the project. Defaults to "redprint-s-projects".
 *   - VERCEL_TEAM_ID           Used instead of the slug when set.
 *   - REQUEST_GYM_LOGO_URL     Wordmark for the email header, as for the other emails.
 *
 * VERCEL_PROJECT_ID is set by Vercel itself on every deployment.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TEAM_SLUG = "redprint-s-projects";
const PROJECT = "redprint-web";

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const token = process.env.VERCEL_ANALYTICS_TOKEN;
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.REQUEST_GYM_FROM_EMAIL;
  const to = process.env.WEEKLY_REPORT_EMAIL ?? process.env.REQUEST_GYM_FOUNDER_EMAIL;
  const missing = Object.entries({ VERCEL_ANALYTICS_TOKEN: token, RESEND_API_KEY: apiKey, REQUEST_GYM_FROM_EMAIL: from, WEEKLY_REPORT_EMAIL: to })
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (!token || !apiKey || !from || !to) {
    console.error(`[weekly-report] missing env vars: ${missing.join(", ")}`);
    return NextResponse.json({ error: "server_misconfigured", missing }, { status: 500 });
  }

  const teamSlug = process.env.VERCEL_TEAM_SLUG ?? TEAM_SLUG;
  const project = process.env.VERCEL_PROJECT_ID ?? PROJECT;

  let report;
  try {
    report = await buildWeeklyReport({ token, project, teamId: process.env.VERCEL_TEAM_ID, teamSlug });
  } catch (err) {
    console.error("[weekly-report] couldn't read Web Analytics", err);
    return NextResponse.json({ error: "analytics_unavailable", detail: String(err).slice(0, 300) }, { status: 502 });
  }

  const email = weeklyReportTemplate(report, {
    logoUrl: process.env.REQUEST_GYM_LOGO_URL ?? "https://www.tapredprint.com/logos/redprint-logo-full.png",
    analyticsUrl: `https://vercel.com/${teamSlug}/${PROJECT}/analytics`,
  });

  if (new URL(req.url).searchParams.get("dry") === "1") {
    return new Response(email.html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }

  const { error } = await new Resend(apiKey).emails.send({ from, to, subject: email.subject, html: email.html, text: email.text });
  if (error) {
    console.error("[weekly-report] email send failed", error);
    return NextResponse.json({ error: "send_failed" }, { status: 502 });
  }

  return NextResponse.json({
    ok: true,
    range: report.range,
    visitors: report.totals.visitors,
    pageviews: report.totals.pageviews,
    events: "rows" in report.events ? report.events.rows.length : report.events.unavailable,
  });
}
