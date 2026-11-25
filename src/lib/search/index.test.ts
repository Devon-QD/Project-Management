import { describe, expect, it } from "vitest";

import { globalSearch } from "@/lib/search/index";

describe("globalSearch", () => {
  it("finds Chaguaramas client by partial query", () => {
    const hits = globalSearch("chag");
    expect(hits.some((h) => h.label.toLowerCase().includes("chaguaramas"))).toBe(
      true
    );
  });
});
