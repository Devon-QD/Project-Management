import { describe, expect, it } from "vitest";

import {
  conflictResult,
  expectedStampFromForm,
  isStaleStamp,
  isStaleVersion,
} from "@/lib/live/conflict";
import { CONFLICT_ERROR, CONFLICT_MESSAGE } from "@/lib/live/types";

describe("optimistic concurrency helpers", () => {
  it("treats a missing expected stamp as not stale (legacy rows)", () => {
    expect(isStaleStamp("2026-01-01T00:00:00.000Z", "")).toBe(false);
    expect(isStaleStamp("2026-01-01T00:00:00.000Z", null)).toBe(false);
    expect(isStaleVersion(3, null)).toBe(false);
  });

  it("conflicts when the expected stamp or version does not match", () => {
    expect(
      isStaleStamp("2026-11-27T21:00:00.000Z", "2020-01-01T00:00:00.000Z")
    ).toBe(true);
    expect(isStaleVersion(2, 1)).toBe(true);
    expect(isStaleVersion(2, 2)).toBe(false);
    expect(
      isStaleStamp("2026-11-27T21:00:00.000Z", "2026-11-27T21:00:00.000Z")
    ).toBe(false);
  });

  it("reads expected_updated_at from form data and shapes the dialog payload", () => {
    const fd = new FormData();
    fd.set("expected_updated_at", "  stamp  ");
    expect(expectedStampFromForm(fd)).toBe("stamp");
    expect(conflictResult({ row: { id: "1" } })).toMatchObject({
      ok: false,
      error: CONFLICT_ERROR,
      message: CONFLICT_MESSAGE,
      row: { id: "1" },
    });
  });
});
