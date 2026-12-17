import type { TagDesign } from "@/components/gyms/RedprintTag";
import { orgs, type Org } from "@/lib/content/orgs";

/**
 * Partners whose logo reads as a single-colour silhouette. Checked by
 * eye against every logo in /public/logos: the others are badges,
 * shields or mascots that flatten into a shape nobody would recognise
 * (a plain shield, a solid disc), so their tags keep the logo's colours.
 */
const ONE_COLOUR = new Set(["waverley_oaks", "az_western", "csun", "gym_it", "pepperdine", "swarthmore", "ymca_middlesex"]);

/** A partner's tag. Every page draws a partner's tag from this, so they match. */
export function orgTagDesign(org: Org): TagDesign {
  return {
    primary: org.primaryColor,
    logoUrl: org.logoSrc,
    logoTreatment: ONE_COLOUR.has(org.id) ? "white" : "original",
  };
}

/** The same, by org id. */
export function orgTagDesignById(id: string): TagDesign {
  const org = orgs.find((o) => o.id === id);
  if (!org) throw new Error(`Unknown org: ${id}`);
  return orgTagDesign(org);
}

/**
 * Redprint's own tag, belonging to no gym: the emblem where a gym's logo
 * would go. White-faced in dark mode and black-faced in light mode, so
 * it stands out from the page either way.
 */
export function genericTagDesign(isDark: boolean): TagDesign {
  return {
    primary: isDark ? "#ffffff" : "#2a2a2d",
    secondary: isDark ? "#dcd8d4" : "#0d0d0f",
    logoUrl: "/logos/redprint-emblem.png",
    logoTreatment: isDark ? "dark" : "white",
    hideMark: true,
  };
}
