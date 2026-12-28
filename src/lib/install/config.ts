/**
 * Install-level settings read from the server's environment at runtime.
 *
 * Nothing here is `NEXT_PUBLIC_*`, so Next does not bake it into the build:
 * one image can serve many customer installs, each with its own values.
 * With none of these set, an install behaves as it did before 1.26.0.
 *
 * Edge-safe (middleware imports it): no Node built-ins.
 */

type Env = Record<string, string | undefined>;

function env(): Env {
  return process.env as Env;
}

function truthy(raw: string | undefined) {
  const v = (raw ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on" || v === "yes";
}

/**
 * `PM_TU_PROVISION=customer`: a hosted customer install. An empty database
 * never gets the sample users or projects; the first Admin comes from
 * `scripts/ops/new-customer-admin.mjs`.
 */
export function isCustomerProvision(e: Env = env()) {
  return (e.PM_TU_PROVISION ?? "").trim().toLowerCase() === "customer";
}

/**
 * `PM_TU_PROVISION=standalone`: a self-installed copy (install/install.sh).
 * An empty database never gets the sample users or projects; instead it
 * gets one Admin, `administrator`, with the random first password the
 * installer made (changed at first sign-in). See src/lib/install/default-admin.ts.
 */
export function isStandaloneProvision(e: Env = env()) {
  return (e.PM_TU_PROVISION ?? "").trim().toLowerCase() === "standalone";
}

/** Customer or standalone install: an empty database stays free of samples. */
export function skipsSampleData(e: Env = env()) {
  return isCustomerProvision(e) || isStandaloneProvision(e);
}

/**
 * `PM_TU_TRUST_PROXY=1`: the app only sits behind a proxy (Caddy) that
 * overwrites `x-client-ip` with the real peer address. The client IP is then
 * read from that header alone; anything a browser sends in X-Forwarded-For,
 * X-Real-IP and the like is ignored.
 */
export function trustProxy(e: Env = env()) {
  return truthy(e.PM_TU_TRUST_PROXY);
}

/** `https://a.example.com/` → `https://a.example.com`; junk → null. */
export function normalizePublicUrl(raw: string | undefined | null): string | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const path = u.pathname.replace(/\/+$/, "");
    return `${u.protocol}//${u.host}${path}`;
  } catch {
    return null;
  }
}

/** `PM_TU_PUBLIC_URL` only (set per install at runtime), or null. */
export function runtimePublicUrl(e: Env = env()): string | null {
  return normalizePublicUrl(e.PM_TU_PUBLIC_URL);
}

/**
 * `NEXT_PUBLIC_APP_URL` as before 1.26.0: written out literally so Next keeps
 * inlining the build-time value. Tests pass their own env instead.
 */
function bakedAppUrl(e?: Env) {
  return e ? e.NEXT_PUBLIC_APP_URL : process.env.NEXT_PUBLIC_APP_URL;
}

/**
 * The address people use to reach this install, for links in emails and
 * reports: `PM_TU_PUBLIC_URL`, else the build-time `NEXT_PUBLIC_APP_URL`,
 * else `fallback`. No trailing slash.
 */
export function publicAppUrl(
  fallback = "http://127.0.0.1:3000",
  e?: Env
): string {
  return (
    runtimePublicUrl(e ?? env()) ??
    normalizePublicUrl(bakedAppUrl(e)) ??
    normalizePublicUrl(fallback) ??
    fallback.replace(/\/+$/, "")
  );
}

/** True when the configured public address is https. */
export function publicUrlIsHttps(e?: Env) {
  const url =
    runtimePublicUrl(e ?? env()) ?? normalizePublicUrl(bakedAppUrl(e));
  return Boolean(url?.startsWith("https://"));
}
