import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  CHANGELOG,
  compareVersions,
  hasUnseenRelease,
  parseVersion,
} from "./changelog";

const pkgVersion = JSON.parse(
  readFileSync(join(process.cwd(), "package.json"), "utf8")
).version as string;

describe("changelog", () => {
  it("has an entry for the version in package.json", () => {
    expect(
      CHANGELOG.map((e) => e.version),
      "add a What's new entry to src/lib/changelog.ts for this release"
    ).toContain(pkgVersion);
  });

  it("lists the package.json version first", () => {
    expect(CHANGELOG[0]?.version).toBe(pkgVersion);
  });

  it("uses unique versions, newest first", () => {
    for (const e of CHANGELOG) expect(parseVersion(e.version), e.version).not.toBeNull();
    for (let i = 1; i < CHANGELOG.length; i++) {
      expect(
        compareVersions(CHANGELOG[i - 1]!.version, CHANGELOG[i]!.version),
        `${CHANGELOG[i - 1]!.version} should be newer than ${CHANGELOG[i]!.version}`
      ).toBeGreaterThan(0);
    }
  });

  it("dates are real ISO days that never go forward down the list", () => {
    for (const e of CHANGELOG) {
      expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new Date(`${e.date}T00:00:00Z`).toISOString().slice(0, 10)).toBe(e.date);
    }
    for (let i = 1; i < CHANGELOG.length; i++) {
      expect(CHANGELOG[i - 1]!.date >= CHANGELOG[i]!.date).toBe(true);
    }
  });

  it("every entry has a title and at least one highlight", () => {
    for (const e of CHANGELOG) {
      expect(e.title.trim()).not.toBe("");
      expect(e.highlights.length).toBeGreaterThan(0);
      for (const h of e.highlights) expect(h.trim()).not.toBe("");
    }
  });
});

describe("version helpers", () => {
  it("compares numerically, not as text", () => {
    expect(compareVersions("1.10.0", "1.9.9")).toBeGreaterThan(0);
    expect(compareVersions("1.4.3", "1.4.3")).toBe(0);
    expect(compareVersions("1.4.3", "1.5.0")).toBeLessThan(0);
  });

  it("flags a release this browser has not seen", () => {
    expect(hasUnseenRelease("1.4.4", null)).toBe(true);
    expect(hasUnseenRelease("1.4.4", "1.4.3")).toBe(true);
    expect(hasUnseenRelease("1.4.4", "1.4.4")).toBe(false);
    expect(hasUnseenRelease("1.4.4", "1.5.0")).toBe(false);
    expect(hasUnseenRelease("0.0.0-dev", null)).toBe(false);
  });
});
