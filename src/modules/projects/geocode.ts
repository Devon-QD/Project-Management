import "server-only";

import { parseCoord, roundCoord } from "@/modules/projects/site-pin";

export type GeocodeHit = {
  lat: number;
  lng: number;
  display_name: string;
};

const NOMINATIM = "https://nominatim.openstreetmap.org";

function userAgent() {
  const version = process.env.NEXT_PUBLIC_APP_VERSION ?? "1.0";
  return `EdgeProjects/${version} (construction PM; site pin; local)`;
}

async function nominatimJson(path: string, params: Record<string, string>) {
  const url = new URL(path, NOMINATIM);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": userAgent(),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`Geocode failed (${res.status})`);
  }
  return res.json() as Promise<unknown>;
}

function hitFromUnknown(row: unknown): GeocodeHit | null {
  if (!row || typeof row !== "object") return null;
  const rec = row as Record<string, unknown>;
  const lat = parseCoord(rec.lat);
  const lng = parseCoord(rec.lon ?? rec.lng);
  if (lat == null || lng == null) return null;
  const display =
    typeof rec.display_name === "string" && rec.display_name.trim()
      ? rec.display_name.trim()
      : `${roundCoord(lat)}, ${roundCoord(lng)}`;
  return { lat: roundCoord(lat), lng: roundCoord(lng), display_name: display };
}

export async function geocodeAddress(
  query: string
): Promise<GeocodeHit | null> {
  const q = query.trim();
  if (!q) return null;
  const data = await nominatimJson("/search", {
    format: "jsonv2",
    limit: "1",
    q,
  });
  const row = Array.isArray(data) ? data[0] : data;
  return hitFromUnknown(row);
}

export async function reverseGeocode(
  lat: number,
  lng: number
): Promise<GeocodeHit | null> {
  const data = await nominatimJson("/reverse", {
    format: "jsonv2",
    lat: String(roundCoord(lat)),
    lon: String(roundCoord(lng)),
    zoom: "18",
  });
  return hitFromUnknown(data);
}
