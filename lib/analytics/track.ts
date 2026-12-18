import { track as send } from "@vercel/analytics";
import type { AnalyticsEvents } from "@/lib/analytics/events";

/**
 * Count one of the site's named actions (browser only).
 *
 * Every call site goes through here, so the events are checked against
 * the list in `events.ts`, and so the tool they are sent to can change
 * in one place. Counting must never break the thing being counted: a
 * blocked or failing tracker is swallowed.
 */
export function track<K extends keyof AnalyticsEvents>(
  name: K,
  ...props: AnalyticsEvents[K] extends undefined ? [] : [AnalyticsEvents[K]]
) {
  try {
    send(name, props[0]);
  } catch {
    // An ad blocker or an offline tab: the click itself still has to work.
  }
}
