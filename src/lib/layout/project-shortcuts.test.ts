// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import {
  MAX_SHORTCUTS,
  noteProjectVisit,
  readShortcuts,
  toggleProjectPin,
} from "@/lib/layout/project-shortcuts";

describe("project shortcuts", () => {
  beforeEach(() => localStorage.clear());

  it("puts the last opened project first, once", () => {
    for (const id of ["a", "b", "a"]) noteProjectVisit("u", id);
    expect(readShortcuts("u").recent).toEqual(["a", "b"]);
  });

  it("pins and unpins, and keeps people apart", () => {
    toggleProjectPin("u", "a");
    expect(readShortcuts("u").pinned).toEqual(["a"]);
    expect(readShortcuts("other").pinned).toEqual([]);
    toggleProjectPin("u", "a");
    expect(readShortcuts("u").pinned).toEqual([]);
  });

  it("caps the list and survives broken storage", () => {
    for (let i = 0; i < MAX_SHORTCUTS + 2; i++) toggleProjectPin("u", `p${i}`);
    expect(readShortcuts("u").pinned).toHaveLength(MAX_SHORTCUTS);
    expect(readShortcuts("u").pinned).toContain(`p${MAX_SHORTCUTS + 1}`);
    localStorage.setItem("pm-tu:project-shortcuts:u", "{nope");
    expect(readShortcuts("u")).toEqual({ pinned: [], recent: [] });
  });
});
