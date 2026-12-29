import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import type { SessionPayload } from "@/lib/auth/session";
import { ROLE_IDS } from "@/lib/permissions";
import { ADMIN_ONLY, PAGE_GATES, pageGate, pageRedirect } from "./page-gates";

vi.mock("server-only", () => ({}));

const APP = "src/app/(app)";
const pages = readdirSync(APP, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith("/page.tsx"))
  .map((file) => ({
    route: `/${file.slice(0, -"/page.tsx".length)}`,
    source: readFileSync(`${APP}/${file}`, "utf8"),
  }));

const as = (role: "Admin" | "Site Staff") =>
  ({ sub: "u1", org_id: "o1", role_id: ROLE_IDS[role], role_name: role, status: "active" }) as unknown as SessionPayload;

describe("page gates", () => {
  it("list the same check as every page that has one", () => {
    const inPages = pages.flatMap(({ route, source }) => {
      const calls = [
        ...source.matchAll(/requirePermissionOrRedirect\(\s*\w+,\s*"([^"]+)"\s*(?:,\s*"([^"]+)"\s*)?,?\s*\)/g),
      ];
      // A call this pattern can't read must not slip through.
      expect(calls.length, route).toBe(source.split("requirePermissionOrRedirect(").length - 1);
      const found = calls.map((c) => ({ route, permission: c[1], fallback: c[2] ?? "/" }));
      const admin = source.match(/if \(!sessionIsAdmin\(session\)\) redirect\("([^"]+)"\)/);
      if (admin) found.push({ route, permission: ADMIN_ONLY, fallback: admin[1]! });
      return found;
    });
    const listed = PAGE_GATES.map((g) => ({ ...g, fallback: g.fallback ?? "/" }));
    const byRoute = (a: { route: string }, b: { route: string }) => a.route.localeCompare(b.route);
    expect(inPages.length).toBeGreaterThan(40);
    expect(listed.sort(byRoute)).toEqual(inPages.sort(byRoute));
  });

  it("find each page's own line from a real address", () => {
    for (const gate of PAGE_GATES) {
      expect(pageGate(gate.route.replace(/\[\w+\]/g, "a1b2"))?.route).toBe(gate.route);
    }
    expect(pageGate("/portfolio/")?.route).toBe("/portfolio");
    expect(pageGate("/portfolio/x")).toBeUndefined();
    expect(pageGate("")).toBeUndefined();
  });

  it("send away only people who may not open the page", () => {
    expect(pageRedirect(as("Site Staff"), "/portfolio")).toBe("/projects");
    expect(pageRedirect(as("Site Staff"), "/projects/p1/cost")).toBe("/");
    expect(pageRedirect(as("Site Staff"), "/projects")).toBeNull();
    expect(pageRedirect(as("Site Staff"), "/settings/updates")).toBe("/settings");
    expect(pageRedirect(as("Admin"), "/portfolio")).toBeNull();
    expect(pageRedirect(as("Admin"), "/settings/updates")).toBeNull();
    expect(pageRedirect(as("Site Staff"), "/my-work")).toBeNull();
  });
});
