/**
 * Pure helpers for the update check (1.53.0): read a GitHub release into the
 * few fields the Updates page needs. No I/O, so the tests feed it JSON.
 */
import { compareVersions, parseVersion } from "@/lib/changelog";

export const DEFAULT_UPDATE_REPO = "Devon-QD/Project-Management";

export type AvailableRelease = {
  version: string;
  title: string;
  notes: string;
  published_at: string | null;
  page_url: string | null;
  /** Bundle the host updater downloads; null when the release has none. */
  bundle_url: string | null;
  bundle_bytes: number | null;
};

/** `edgeprojects-1.53.0-linux-amd64.tar.gz` for version 1.53.0. */
export function bundleAssetName(version: string) {
  return `edgeprojects-${version}-linux-amd64.tar.gz`;
}

type GithubAsset = { name?: unknown; browser_download_url?: unknown; size?: unknown };

/** GitHub `releases/latest` JSON → release, or null when it isn't one of ours. */
export function parseGithubRelease(json: unknown): AvailableRelease | null {
  if (!json || typeof json !== "object") return null;
  const r = json as Record<string, unknown>;
  if (r.draft === true || r.prerelease === true) return null;
  const tag = typeof r.tag_name === "string" ? r.tag_name.trim() : "";
  const version = tag.replace(/^v/i, "");
  if (!parseVersion(version)) return null;
  const assets = Array.isArray(r.assets) ? (r.assets as GithubAsset[]) : [];
  const bundle = assets.find((a) => a?.name === bundleAssetName(version));
  const name = typeof r.name === "string" ? r.name.trim() : "";
  return {
    version,
    title: name || `EdgeProjects ${version}`,
    notes: typeof r.body === "string" ? r.body : "",
    published_at: typeof r.published_at === "string" ? r.published_at : null,
    page_url: typeof r.html_url === "string" ? r.html_url : null,
    bundle_url:
      bundle && typeof bundle.browser_download_url === "string"
        ? bundle.browser_download_url
        : null,
    bundle_bytes: bundle && typeof bundle.size === "number" ? bundle.size : null,
  };
}

/** True when `latest` is a newer, installable version than `current`. */
export function isUpdateAvailable(
  current: string,
  latest: AvailableRelease | null | undefined
): latest is AvailableRelease {
  return Boolean(
    latest?.bundle_url &&
      parseVersion(current) &&
      compareVersions(latest.version, current) > 0
  );
}

/** `owner/name` with safe characters only, else the default repository. */
export function normalizeRepo(raw: string | undefined | null) {
  const s = (raw ?? "").trim();
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(s) ? s : DEFAULT_UPDATE_REPO;
}

/** Release notes markdown → plain lines for the page (bullets keep a flag). */
export function notesToLines(md: string): { text: string; bullet: boolean }[] {
  return md
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^#+\s*$/.test(l))
    .map((l) => {
      const bullet = /^[-*]\s+/.test(l);
      const text = l
        .replace(/^[-*]\s+/, "")
        .replace(/^#+\s+/, "")
        .replace(/\*\*(.+?)\*\*/g, "$1")
        .replace(/`([^`]+)`/g, "$1");
      return { text, bullet };
    });
}

/** What the Updates page says first. A check that failed says nothing about being up to date. */
export function updateSummary(check: {
  enabled: boolean;
  available: boolean;
  latest: { version: string } | null;
  error: string | null;
  checked_at: string | null;
}): string {
  if (!check.enabled) return "Checking for updates is turned off on this install (PM_TU_UPDATE_CHECK).";
  if (check.available && check.latest) return `Version ${check.latest.version} is available.`;
  if (check.error) return "Couldn't check for a newer version.";
  return check.checked_at ? "You have the latest version." : "Not checked yet.";
}
