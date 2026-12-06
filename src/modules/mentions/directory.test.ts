import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/local-users", () => ({
  listLocalUsers: () => [
    { id: "u-3", org_id: "org-1", full_name: "Sam Lee", email: "sam3@x.test", role_name: "Viewer", status: "active" },
    { id: "u-1", org_id: "org-1", full_name: "Sam Lee", email: "sam1@x.test", role_name: "Viewer", status: "active" },
    { id: "u-2", org_id: "org-1", full_name: "Alex Kim", email: "alex@x.test", role_name: "Admin", status: "disabled" },
    { id: "u-9", org_id: "org-2", full_name: "Other Org", email: "o@x.test", role_name: "Admin", status: "active" },
  ],
}));

import { sameData } from "@/lib/same-data";
import { mentionDirectory } from "@/modules/mentions/directory";

describe("mention directory order (1.39.0)", () => {
  it("sorts by name then id, so two reads hold the same data", () => {
    const first = mentionDirectory("org-1");
    expect(first.map((u) => u.id)).toEqual(["u-2", "u-1", "u-3"]);
    expect(first[0]!.active).toBe(false);
    expect(sameData(first, mentionDirectory("org-1"))).toBe(true);
  });
});
