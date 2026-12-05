/** App-wide locale and identity defaults (SPEC §18). */

export const APP_NAME = "EdgeProjects";
export const APP_TAGLINE = "Intelligent Project Management";
export const COMPANY_NAME = "Inverted Edge Solutions Limited";
export const COMPANY_URL = "https://inverted-edge.com/";

/** package.json `version`, inlined at build time by next.config.ts. */
export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "0.0.0";

/** Build year (not render time) so server and client HTML always match. */
export const COPYRIGHT_YEAR =
  process.env.NEXT_PUBLIC_APP_BUILD_YEAR ?? String(new Date().getFullYear());

export const BASE_CURRENCY = "TTD" as const;
export const BASE_CURRENCY_SYMBOL = "TT$";

export const TIMEZONE = "America/Port_of_Spain";
export const DATE_LOCALE = "en-TT";
export const DATE_FORMAT = "DD/MM/YYYY";

export const APP_DESCRIPTION =
  "Construction project management — schedule, cost, supply and risk in one place.";
