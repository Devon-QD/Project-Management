import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { ROLE_IDS } from "@/lib/permissions";
import type { SessionPayload } from "@/lib/auth/session";
import { globalSearch } from "@/lib/search/index";

const who = (o: { sub: string; role_name: string; role_id: string; email?: string }) =>
  ({
    email: "someone@example.test",
    full_name: "Someone",
    org_id: "00000000-0000-4000-8000-000000000001",
    status: "active",
    ...o,
  }) as SessionPayload;

const admin = who({
  sub: "00000000-0000-4000-8000-000000000101",
  role_name: "Admin",
  role_id: ROLE_IDS.Admin,
});
const viewer = who({
  sub: "00000000-0000-4000-8000-000000000104",
  role_name: "Viewer",
  role_id: ROLE_IDS.Viewer,
});

describe("globalSearch", () => {
  it("finds Chaguaramas client by partial query", () => {
    const hits = globalSearch("chag", 20, admin);
    expect(hits.some((h) => h.label.toLowerCase().includes("chaguaramas"))).toBe(
      true
    );
  });

  it("omits project hits the viewer is not on", () => {
    const hits = globalSearch("chag", 20, viewer);
    expect(hits.some((h) => h.type === "project")).toBe(false);
  });

  it("shows people and companies to nobody signed in as a portal guest", () => {
    const guest = who({
      sub: "guest",
      role_name: "Viewer",
      role_id: ROLE_IDS.Viewer,
      email: "client@portal.pm-tu.local",
    });
    expect(globalSearch("a", 200, admin).some((h) => h.type === "user")).toBe(true);
    const kinds = globalSearch("a", 200, guest).map((h) => h.type);
    expect(kinds).not.toContain("user");
    expect(kinds).not.toContain("contact");
    expect(kinds).not.toContain("company");
  });
});
