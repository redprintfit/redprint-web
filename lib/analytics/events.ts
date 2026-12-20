/*
 * The actions the site counts, and what each is called in a report.
 *
 * One place, so the code that sends an event and the weekly email that
 * reads it back can't drift apart. No imports: this is loaded on the
 * server (the report) as well as in the browser.
 *
 * Vercel's Pro plan keeps two properties per event, so no event here
 * carries more than two. Nothing a visitor types is ever sent: not the
 * website they enter into the tag designer, not a name, not an email.
 */

export type AnalyticsEvents = {
  /** Any link through to the web app's tag designer. */
  order_tags_click: { location: "hero" | "closing" | "nav" | "nav_mobile" | "menu" | "studio" };
  /** The tag designer was given a website: did a tag come back? */
  tag_preview: { result: "shown" | "failed" };
  /** "Try another color" on a tag preview. */
  tag_regenerate: undefined;
  /** A visitor picked one of the heat map's three views themselves. */
  floor_view_select: { view: "heat" | "machine" | "status" };
  /** The "Download the app" sheet was opened. */
  download_open: undefined;
  store_click: { store: "app_store" | "google_play"; location: "modal" | "footer" };
  contact_submit: undefined;
  request_gym_submit: { role: "member" | "owner"; location: "modal" | "page_end" };
  /** From the member side of the site through to /for-gyms. */
  for_gyms_click: { location: "nav" | "menu" };
  sign_in_click: { location: "nav" | "menu" };
};

export type AnalyticsEventName = keyof AnalyticsEvents;

/** How each event reads in the weekly email, in the order it lists them. */
export const EVENT_LABELS: Record<AnalyticsEventName, string> = {
  order_tags_click: "Clicked through to order tags",
  tag_preview: "Tried the tag designer",
  tag_regenerate: "Asked for another tag color",
  request_gym_submit: "Requested Redprint for a gym",
  contact_submit: "Sent a contact message",
  floor_view_select: "Explored the floor heat map",
  for_gyms_click: "Went from the home page to For gyms",
  download_open: "Opened Download the app",
  store_click: "Clicked through to an app store",
  sign_in_click: "Clicked Sign in",
};

/**
 * The one breakdown worth showing under an event: which property to
 * split it by, and how to word each value.
 */
export const EVENT_BREAKDOWNS: Partial<Record<AnalyticsEventName, { by: string; values: Record<string, string> }>> = {
  order_tags_click: {
    by: "location",
    values: {
      hero: "Top of the page",
      studio: "Tag designer",
      closing: "Bottom of the page",
      nav: "Navigation bar",
      nav_mobile: "Navigation bar (phone)",
      menu: "Phone menu",
    },
  },
  tag_preview: { by: "result", values: { shown: "Got a tag", failed: "Site couldn't be read" } },
  request_gym_submit: { by: "role", values: { member: "Members", owner: "Gym staff" } },
  floor_view_select: { by: "view", values: { heat: "Usage heat map", machine: "Machine profiles", status: "Maintenance" } },
  store_click: { by: "store", values: { app_store: "App Store", google_play: "Google Play" } },
};
