import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/constants", () => ({ APP_VERSION: "1.52.0" }));

import {
  bundleAssetName,
  isUpdateAvailable,
  normalizeRepo,
  notesToLines,
  parseGithubRelease,
  updateSummary,
} from "@/modules/updates/release";

function release(version: string, extra: Record<string, unknown> = {}) {
  return {
    tag_name: `v${version}`,
    name: `EdgeProjects ${version}: something new`,
    body: "## Highlights\n- **First** thing\n- Second `thing`",
    published_at: "2026-12-08T10:00:00Z",
    html_url: `https://github.com/o/r/releases/tag/v${version}`,
    assets: [
      {
        name: bundleAssetName(version),
        browser_download_url: `https://github.com/o/r/releases/download/v${version}/${bundleAssetName(version)}`,
        size: 1_300_000_000,
      },
    ],
    ...extra,
  };
}

describe("release parsing", () => {
  it("reads version, notes and the bundle", () => {
    const r = parseGithubRelease(release("1.53.0"))!;
    expect(r.version).toBe("1.53.0");
    expect(r.bundle_url).toContain("edgeprojects-1.53.0-linux-amd64.tar.gz");
    expect(r.bundle_bytes).toBe(1_300_000_000);
  });

  it("ignores drafts, prereleases and odd tags", () => {
    expect(parseGithubRelease(release("1.53.0", { draft: true }))).toBeNull();
    expect(parseGithubRelease(release("1.53.0", { prerelease: true }))).toBeNull();
    expect(parseGithubRelease({ tag_name: "nightly" })).toBeNull();
  });

  it("offers only newer releases that carry a bundle", () => {
    expect(isUpdateAvailable("1.52.0", parseGithubRelease(release("1.53.0")))).toBe(true);
    expect(isUpdateAvailable("1.52.0", parseGithubRelease(release("1.52.0")))).toBe(false);
    expect(isUpdateAvailable("1.53.0", parseGithubRelease(release("1.52.1")))).toBe(false);
    expect(
      isUpdateAvailable("1.52.0", parseGithubRelease(release("1.53.0", { assets: [] })))
    ).toBe(false);
  });

  it("keeps the repository to owner/name", () => {
    expect(normalizeRepo("acme/app")).toBe("acme/app");
    expect(normalizeRepo("../../evil")).toBe("Devon-QD/Project-Management");
    expect(normalizeRepo(undefined)).toBe("Devon-QD/Project-Management");
  });

  it("turns notes into plain lines", () => {
    expect(notesToLines("## Highlights\n- **First** thing\n- Second `thing`")).toEqual([
      { text: "Highlights", bullet: false },
      { text: "First thing", bullet: true },
      { text: "Second thing", bullet: true },
    ]);
  });
});

describe("update check and request", () => {
  let dir: string;
  const prevDir = process.env.PM_TU_DATA_DIR;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-tu-updates-"));
    process.env.PM_TU_DATA_DIR = dir;
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(dir, { recursive: true, force: true });
    if (prevDir === undefined) delete process.env.PM_TU_DATA_DIR;
    else process.env.PM_TU_DATA_DIR = prevDir;
  });

  it("asks GitHub once, then answers from the cache", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(release("1.53.0"))));
    vi.stubGlobal("fetch", fetchMock);
    const store = await import("@/modules/updates/store");
    const first = await store.checkForUpdate();
    expect(first.available).toBe(true);
    expect(first.latest?.version).toBe("1.53.0");
    await store.checkForUpdate();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.cachedUpdateCheck().available).toBe(true);
  });

  it("a failed check keeps the last good answer", async () => {
    const store = await import("@/modules/updates/store");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(release("1.53.0")))));
    await store.checkForUpdate();
    const cache = path.join(dir, "update", "latest.json");
    const old = JSON.parse(fs.readFileSync(cache, "utf8"));
    old.checked_at = "2000-01-01T00:00:00Z";
    fs.writeFileSync(cache, JSON.stringify(old));
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    const again = await store.checkForUpdate();
    expect(again.error).toMatch(/Couldn't reach GitHub/);
    expect(again.latest?.version).toBe("1.53.0");
  });

  it("no published releases means no update", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    const store = await import("@/modules/updates/store");
    const r = await store.checkForUpdate();
    expect(r.available).toBe(false);
    expect(r.error).toBeNull();
  });

  it("the updater counts only while its heartbeat is fresh", async () => {
    const store = await import("@/modules/updates/store");
    expect(store.readUpdaterInfo()).toBeNull();
    fs.mkdirSync(path.join(dir, "update"), { recursive: true });
    const now = Date.parse("2026-12-08T10:00:00Z");
    fs.writeFileSync(
      path.join(dir, "update", "updater.json"),
      JSON.stringify({ seen_at: "2026-12-08T09:59:30Z", version: "1" })
    );
    expect(store.readUpdaterInfo(now)?.version).toBe("1");
    expect(store.readUpdaterInfo(now + 10 * 60_000)).toBeNull();
  });

  it("a request is written with a queued status", async () => {
    const store = await import("@/modules/updates/store");
    store.writeUpdateRequest({
      version: "1.53.0",
      from_version: "1.52.0",
      requested_by: "administrator@edgeprojects.local",
      requested_at: "2026-12-08T10:00:00Z",
    });
    expect(store.readUpdateRequest()?.version).toBe("1.53.0");
    expect(store.readUpdateStatus()?.state).toBe("queued");
  });

  it("only says up to date after a check that worked", () => {
    const base = { enabled: true, available: false, latest: null, error: null, checked_at: "2026-12-29T07:00:00Z" };
    expect(updateSummary(base)).toBe("You have the latest version.");
    expect(updateSummary({ ...base, error: "Couldn't reach GitHub (is this machine online?)" })).toBe("Couldn't check for a newer version.");
    expect(updateSummary({ ...base, checked_at: null })).toBe("Not checked yet.");
    expect(updateSummary({ ...base, available: true, latest: { version: "1.60.0" }, error: "x" })).toBe("Version 1.60.0 is available.");
  });
});
