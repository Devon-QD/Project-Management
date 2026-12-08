import "server-only";

import fs from "node:fs";
import path from "node:path";

import { APP_VERSION } from "@/lib/constants";
import { dataDir } from "@/lib/persistence/db";
import {
  isUpdateAvailable,
  normalizeRepo,
  parseGithubRelease,
  type AvailableRelease,
} from "@/modules/updates/release";

/**
 * Updates (1.53.0). The app only ever *asks* for an update: an Admin presses
 * Install update, which writes update/request.json on the data volume. The
 * host updater (install/updater.sh, a systemd timer that install.sh sets up)
 * picks the request up, backs up, installs the bundle and writes
 * update/status.json. It also writes update/updater.json every run, so the
 * page knows whether this machine has an updater at all.
 *
 * The check for new versions reads GitHub's latest release at most every
 * six hours (cached in update/latest.json, shared by all workers).
 */

export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
/** Updater runs every 30 s; older than this and it counts as missing. */
const UPDATER_STALE_MS = 3 * 60 * 1000;
const MANUAL_CHECK_MIN_MS = 30 * 1000;

export type UpdateCheck = {
  current: string;
  latest: AvailableRelease | null;
  available: boolean;
  checked_at: string | null;
  error: string | null;
  enabled: boolean;
  repo: string;
};

export type UpdaterInfo = { seen_at: string; version?: string } | null;

export type UpdateRequest = {
  version: string;
  from_version: string;
  requested_by: string;
  requested_at: string;
};

export type UpdateStatus = {
  state: "queued" | "downloading" | "installing" | "done" | "failed";
  version: string;
  from_version?: string;
  message?: string;
  at: string;
};

function updateDir() {
  return path.join(dataDir(), "update");
}

function readJson<T>(name: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(updateDir(), name), "utf8")) as T;
  } catch {
    return null;
  }
}

function writeJson(name: string, value: unknown) {
  fs.mkdirSync(updateDir(), { recursive: true });
  const file = path.join(updateDir(), name);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

export function updateCheckEnabled() {
  const v = (process.env.PM_TU_UPDATE_CHECK ?? "").trim().toLowerCase();
  return !(v === "0" || v === "off" || v === "false" || v === "no");
}

export function updateRepo() {
  return normalizeRepo(process.env.PM_TU_UPDATE_REPO);
}

type Cache = {
  repo: string;
  checked_at: string;
  latest: AvailableRelease | null;
  error: string | null;
};

function summarize(cache: Cache | null): UpdateCheck {
  const repo = updateRepo();
  const fresh = cache && cache.repo === repo ? cache : null;
  return {
    current: APP_VERSION,
    latest: fresh?.latest ?? null,
    available: isUpdateAvailable(APP_VERSION, fresh?.latest),
    checked_at: fresh?.checked_at ?? null,
    error: fresh?.error ?? null,
    enabled: updateCheckEnabled(),
    repo,
  };
}

/** Last known result, no network. */
export function cachedUpdateCheck(): UpdateCheck {
  return summarize(readJson<Cache>("latest.json"));
}

let inflight: Promise<UpdateCheck> | null = null;

async function fetchLatest(): Promise<UpdateCheck> {
  const repo = updateRepo();
  let latest: AvailableRelease | null = null;
  let error: string | null = null;
  try {
    // PM_TU_UPDATE_FEED_URL: a releases/latest-shaped JSON (tests, mirrors).
    const feed =
      process.env.PM_TU_UPDATE_FEED_URL?.trim() ||
      `https://api.github.com/repos/${repo}/releases/latest`;
    const res = await fetch(feed, {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": "EdgeProjects-update-check",
      },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (res.status === 404) {
      latest = null; // no releases published yet
    } else if (!res.ok) {
      error = `GitHub answered ${res.status}`;
    } else {
      latest = parseGithubRelease(await res.json());
    }
  } catch (err) {
    error =
      err instanceof Error && err.name === "TimeoutError"
        ? "GitHub did not answer in time"
        : "Couldn't reach GitHub (is this machine online?)";
  }
  const prev = readJson<Cache>("latest.json");
  const cache: Cache = {
    repo,
    checked_at: new Date().toISOString(),
    // A failed check keeps the last good answer.
    latest: error ? (prev?.repo === repo ? prev.latest : null) : latest,
    error,
  };
  try {
    writeJson("latest.json", cache);
  } catch {
    // read-only data dir: the answer still goes back to the caller
  }
  return summarize(cache);
}

/**
 * Check GitHub when the cached answer is older than six hours (or `force`).
 * Manual checks are limited to one every 30 seconds.
 */
export async function checkForUpdate(opts: { force?: boolean } = {}): Promise<UpdateCheck> {
  const cached = cachedUpdateCheck();
  if (!cached.enabled) return cached;
  const age = cached.checked_at ? Date.now() - Date.parse(cached.checked_at) : Infinity;
  const due = opts.force ? age >= MANUAL_CHECK_MIN_MS : age >= CHECK_EVERY_MS;
  if (!due) return cached;
  inflight ??= fetchLatest().finally(() => {
    inflight = null;
  });
  return inflight;
}

/** Start a check in the background when one is due; never waits. */
export function refreshUpdateCheckSoon() {
  void checkForUpdate().catch(() => {});
}

export function readUpdaterInfo(now = Date.now()): UpdaterInfo {
  const info = readJson<{ seen_at?: string; version?: string }>("updater.json");
  if (!info?.seen_at) return null;
  const seen = Date.parse(info.seen_at);
  if (!Number.isFinite(seen) || now - seen > UPDATER_STALE_MS) return null;
  return { seen_at: info.seen_at, version: info.version };
}

export function readUpdateRequest(): UpdateRequest | null {
  return readJson<UpdateRequest>("request.json");
}

export function readUpdateStatus(): UpdateStatus | null {
  return readJson<UpdateStatus>("status.json");
}

export function writeUpdateRequest(req: UpdateRequest) {
  writeJson("request.json", req);
  writeJson("status.json", {
    state: "queued",
    version: req.version,
    from_version: req.from_version,
    at: req.requested_at,
  } satisfies UpdateStatus);
}

/** Everything the Updates page and its polling need. */
export function updateOverview() {
  return {
    check: cachedUpdateCheck(),
    updater: readUpdaterInfo(),
    request: readUpdateRequest(),
    status: readUpdateStatus(),
  };
}
export type UpdateOverview = ReturnType<typeof updateOverview>;
