import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  readSidebarCollapsed,
  SIDEBAR_COLLAPSED_STORAGE_KEY,
  writeSidebarCollapsed,
} from "@/lib/layout/sidebar-pref";

function mockStorage() {
  const store = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    clear: () => store.clear(),
  };
  vi.stubGlobal("localStorage", localStorage);
  return localStorage;
}

describe("sidebar-pref", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    mockStorage();
  });

  it("defaults to expanded when unset", () => {
    expect(readSidebarCollapsed()).toBe(false);
  });

  it("round-trips collapsed state", () => {
    writeSidebarCollapsed(true);
    expect(localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe("1");
    expect(readSidebarCollapsed()).toBe(true);

    writeSidebarCollapsed(false);
    expect(readSidebarCollapsed()).toBe(false);
  });
});