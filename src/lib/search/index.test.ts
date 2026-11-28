import { describe, expect, it } from "vitest";

import { ROLE_IDS } from "@/lib/permissions";
import { globalSearch } from "@/lib/search/index";

const admin = {
  sub: "00000000-0000-4000-8000-000000000101",
  role_name: "Admin",
  role_id: ROLE_IDS.Admin,
};
const viewer = {
  sub: "00000000-0000-4000-8000-000000000104",
  role_name: "Viewer",
  role_id: ROLE_IDS.Viewer,
};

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
});
