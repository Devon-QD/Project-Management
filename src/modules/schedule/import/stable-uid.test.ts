import { describe, expect, it } from "vitest";

import { assignExportUids } from "@/modules/schedule/import/stable-uid";

describe("assignExportUids", () => {
  it("reuses unique numeric import_uid and fills gaps", () => {
    const map = assignExportUids([
      { id: "piling", import_uid: "3" },
      { id: "civil", import_uid: null },
      { id: "handover", import_uid: "3" },
    ]);
    expect(map.get("piling")).toBe(3);
    expect(map.get("civil")).toBe(1);
    expect(map.get("handover")).toBe(2);
  });
});
