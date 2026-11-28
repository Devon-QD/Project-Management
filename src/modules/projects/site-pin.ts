/** Shared site-pin helpers. Safe on server and client (no `window`). */

export type SitePin = {
  lat: number;
  lng: number;
  source: "project" | "fallback";
  address: string | null;
};

export type SiteLocation = {
  site_address: string | null;
  site_lat: number | null;
  site_lng: number | null;
};

export function parseCoord(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const raw = typeof value === "number" ? value : String(value).trim();
  if (raw === "") return null;
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) ? n : null;
}

export function roundCoord(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export function formatCoord(n: number): string {
  return roundCoord(n).toFixed(6);
}

function envCoord(name: string): number | null {
  if (typeof process === "undefined") return null;
  return parseCoord(process.env[name]);
}

export function normalizeSiteInput(input: {
  site_address?: unknown;
  site_lat?: unknown;
  site_lng?: unknown;
}): { ok: true; value: SiteLocation } | { ok: false; error: string } {
  const addressRaw =
    input.site_address === null || input.site_address === undefined
      ? ""
      : String(input.site_address).trim();
  const site_address = addressRaw ? addressRaw.slice(0, 300) : null;
  const lat = parseCoord(input.site_lat);
  const lng = parseCoord(input.site_lng);

  if ((lat == null) !== (lng == null)) {
    return {
      ok: false,
      error: "Latitude and longitude must both be set, or both empty.",
    };
  }
  if (lat != null && (lat < -90 || lat > 90)) {
    return { ok: false, error: "Latitude must be between -90 and 90." };
  }
  if (lng != null && (lng < -180 || lng > 180)) {
    return { ok: false, error: "Longitude must be between -180 and 180." };
  }

  return {
    ok: true,
    value: {
      site_address,
      site_lat: lat == null ? null : roundCoord(lat),
      site_lng: lng == null ? null : roundCoord(lng),
    },
  };
}

export function resolveSitePin(project: {
  site_address?: string | null;
  site_lat?: number | null;
  site_lng?: number | null;
}): SitePin | null {
  const parsed = normalizeSiteInput({
    site_address: project.site_address,
    site_lat: project.site_lat,
    site_lng: project.site_lng,
  });
  if (
    parsed.ok &&
    parsed.value.site_lat != null &&
    parsed.value.site_lng != null
  ) {
    return {
      lat: parsed.value.site_lat,
      lng: parsed.value.site_lng,
      source: "project",
      address: parsed.value.site_address,
    };
  }

  const fallbackLat = envCoord("NEXT_PUBLIC_MAP_FALLBACK_LAT");
  const fallbackLng = envCoord("NEXT_PUBLIC_MAP_FALLBACK_LNG");
  if (fallbackLat != null && fallbackLng != null) {
    const fb = normalizeSiteInput({
      site_address: project.site_address,
      site_lat: fallbackLat,
      site_lng: fallbackLng,
    });
    if (fb.ok && fb.value.site_lat != null && fb.value.site_lng != null) {
      return {
        lat: fb.value.site_lat,
        lng: fb.value.site_lng,
        source: "fallback",
        address: parsed.ok ? parsed.value.site_address : null,
      };
    }
  }
  return null;
}

/** OSM tiles need no key. Optional Mapbox/other URL uses NEXT_PUBLIC_MAP_TILE_TOKEN. */
export function mapTileLayer(): { url: string; attribution: string } {
  const osm = {
    url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  };
  const custom =
    typeof process !== "undefined"
      ? process.env.NEXT_PUBLIC_MAP_TILE_URL
      : undefined;
  const token =
    typeof process !== "undefined"
      ? process.env.NEXT_PUBLIC_MAP_TILE_TOKEN
      : undefined;
  if (!custom) return osm;
  if (custom.includes("{token}") && !token) return osm;
  return {
    url: token ? custom.replaceAll("{token}", token) : custom,
    attribution: osm.attribution,
  };
}
