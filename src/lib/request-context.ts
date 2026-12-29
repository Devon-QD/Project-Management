import { headers } from "next/headers";

import { trustProxy } from "@/lib/install/config";

/** Canonical headers we set in middleware for consistent server reads. */
export const CLIENT_IP_HEADER = "x-client-ip";
export const CLIENT_UA_HEADER = "x-client-user-agent";
export const REQUEST_ID_HEADER = "x-request-id";
/** The address asked for; a layout has no other way to know it. */
export const REQUEST_PATH_HEADER = "x-pm-tu-path";

export type GeoContext = {
  city: string | null;
  region: string | null;
  country: string | null;
};

export type RequestContext = {
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
  geo: GeoContext;
};

/**
 * Prefer the first public-looking hop from x-forwarded-for.
 * Falls back to x-real-ip / cf-connecting-ip / x-vercel-forwarded-for.
 *
 * Behind a trusted proxy (`PM_TU_TRUST_PROXY=1`) every one of those can be
 * typed by the browser, so only `x-client-ip` counts: Caddy overwrites it
 * with the real peer (`header_up X-Client-IP {remote_host}`). That keeps the
 * audit IP and the per-IP login limit out of the client's hands.
 */
export function extractClientIp(headerMap: Headers): string | null {
  if (trustProxy()) return normalizeIp(headerMap.get(CLIENT_IP_HEADER));
  const candidates = [
    headerMap.get(CLIENT_IP_HEADER),
    headerMap.get("x-forwarded-for")?.split(",")[0]?.trim(),
    headerMap.get("x-real-ip"),
    headerMap.get("cf-connecting-ip"),
    headerMap.get("x-vercel-forwarded-for")?.split(",")[0]?.trim(),
  ];

  for (const value of candidates) {
    const cleaned = normalizeIp(value);
    if (cleaned) return cleaned;
  }
  return null;
}

export function normalizeIp(value: string | null | undefined): string | null {
  if (!value) return null;
  let ip = value.trim();
  if (!ip) return null;

  // Strip IPv6 brackets and optional port on IPv4 ("1.2.3.4:1234")
  if (ip.startsWith("[")) {
    const end = ip.indexOf("]");
    if (end !== -1) ip = ip.slice(1, end);
  } else if (ip.includes(".") && ip.includes(":")) {
    ip = ip.split(":")[0] ?? ip;
  }

  return ip.slice(0, 64) || null;
}

export function extractUserAgent(headerMap: Headers): string | null {
  const ua =
    headerMap.get(CLIENT_UA_HEADER) ?? headerMap.get("user-agent") ?? null;
  if (!ua) return null;
  const trimmed = ua.trim().slice(0, 512);
  return trimmed.length > 0 ? trimmed : null;
}

export function extractGeo(headerMap: Headers): GeoContext {
  return {
    city: headerMap.get("x-vercel-ip-city"),
    region: headerMap.get("x-vercel-ip-country-region"),
    country: headerMap.get("x-vercel-ip-country"),
  };
}

/**
 * Server-only request context for audit / auth_events (SPEC §10).
 * Call from Server Actions, Route Handlers, or Server Components.
 */
export async function getRequestContext(): Promise<RequestContext> {
  const headerMap = await headers();
  return {
    ipAddress: extractClientIp(headerMap),
    userAgent: extractUserAgent(headerMap),
    requestId: headerMap.get(REQUEST_ID_HEADER),
    geo: extractGeo(headerMap),
  };
}

/**
 * Headers to attach to outbound Supabase / PostgREST calls so SQL
 * triggers can later read IP & UA via request.headers (SPEC §10.2).
 */
export function supabaseForwardHeaders(ctx: {
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
}): Record<string, string> {
  const out: Record<string, string> = {};
  if (ctx.ipAddress) {
    out["x-forwarded-for"] = ctx.ipAddress;
    out[CLIENT_IP_HEADER] = ctx.ipAddress;
  }
  if (ctx.userAgent) {
    out["user-agent"] = ctx.userAgent;
    out[CLIENT_UA_HEADER] = ctx.userAgent;
  }
  if (ctx.requestId) {
    out[REQUEST_ID_HEADER] = ctx.requestId;
  }
  return out;
}
