import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  reloadSqlCollections: vi.fn(),
  ensureSqlSotHydrated: vi.fn(),
  connection: vi.fn(async () => {}),
}));

vi.mock("@/lib/persistence/sync", () => ({
  reloadSqlCollections: (...args: unknown[]) =>
    mocks.reloadSqlCollections(...args),
  ensureSqlSotHydrated: (...args: unknown[]) =>
    mocks.ensureSqlSotHydrated(...args),
}));
vi.mock("next/server", () => ({
  connection: () => mocks.connection(),
}));

import {
  reloadLiveSessionLists,
  sessionListCollectionKeys,
} from "@/lib/live/session-lists";

describe("session list SQL reload", () => {
  beforeEach(() => {
    mocks.reloadSqlCollections.mockReset();
    mocks.ensureSqlSotHydrated.mockReset();
    mocks.connection.mockClear();
  });

  it("covers My Work, projects, and user_sessions", () => {
    const keys = sessionListCollectionKeys();
    expect(keys.has("tasks")).toBe(true);
    expect(keys.has("notifications")).toBe(true);
    expect(keys.has("projects")).toBe(true);
    expect(keys.has("user_sessions")).toBe(true);
  });

  it("reloads SQL without forcing through the live transport freshness window", async () => {
    mocks.reloadSqlCollections.mockResolvedValue(undefined);
    mocks.ensureSqlSotHydrated.mockResolvedValue(undefined);
    await reloadLiveSessionLists();
    expect(mocks.connection).toHaveBeenCalled();
    expect(mocks.ensureSqlSotHydrated).toHaveBeenCalled();
    expect(mocks.reloadSqlCollections).toHaveBeenCalledWith(expect.any(Set));
    expect(mocks.reloadSqlCollections.mock.calls[0]![1]?.force).toBeUndefined();
  });
});
