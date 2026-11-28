import { describe, expect, it } from "vitest";

import { inspectionResultFromItems } from "@/modules/field-control/store";
import { listOfflineDrafts, saveOfflineDraft, syncOfflineDrafts } from "@/modules/scale/store";

describe("offline drafts", () => {
  it("sync turns pending drafts into records once and links them", () => {
    saveOfflineDraft({ org_id: "o1", project_id: "p1", kind: "daily_log", body: "Poured pile cap 4", created_by: "Site" });
    saveOfflineDraft({ org_id: "o1", project_id: "p2", kind: "daily_log", body: "Other project", created_by: "Site" });
    const made: string[] = [];
    const first = syncOfflineDrafts("o1", "p1", (d) => {
      made.push(d.body);
      return `log-${made.length}`;
    });
    expect(first).toEqual({ created: 1, failed: 0 });
    expect(made).toEqual(["Poured pile cap 4"]);
    const [row] = listOfflineDrafts("p1");
    expect(row).toMatchObject({ synced: true, synced_entity_id: "log-1", body: "Poured pile cap 4" });
    expect(syncOfflineDrafts("o1", "p1", () => "again")).toEqual({ created: 0, failed: 0 });
    expect(listOfflineDrafts("p2")[0]?.synced).toBe(false);
  });
});

describe("inspection checklist result", () => {
  const item = (passed: boolean | null) => ({ label: "x", passed, note: "" });
  it("fails on any failed item and passes only when every item passes", () => {
    expect(inspectionResultFromItems([item(true), item(false)], "pass")).toBe("fail");
    expect(inspectionResultFromItems([item(true), item(true)], "pending")).toBe("pass");
    expect(inspectionResultFromItems([item(true), item(null)], "pending")).toBe("pending");
  });
});
