import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getProject: vi.fn(),
  reloadSqlCollections: vi.fn(),
  flushPersistence: vi.fn(async () => undefined),
  persistenceDb: vi.fn(() => null),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  connection: vi.fn(async () => {}),
}));

vi.mock("@/modules/projects/store", () => ({
  getProject: (...args: unknown[]) => mocks.getProject(...args),
  listProjectMembers: () => [],
  listProjectMembershipsForUser: () => [],
}));
vi.mock("@/lib/persistence/sync", () => ({
  reloadSqlCollections: (...args: unknown[]) =>
    mocks.reloadSqlCollections(...args),
  flushPersistence: (...args: unknown[]) =>
    mocks.flushPersistence(...(args as [])),
  persistenceDb: () => mocks.persistenceDb(),
}));
vi.mock("next/navigation", () => ({
  notFound: () => mocks.notFound(),
}));
vi.mock("next/server", () => ({
  connection: () => mocks.connection(),
}));

import { ROLE_IDS } from "@/lib/permissions";
import {
  commitLiveProject,
  requireProjectOrNotFound,
  resolveLiveProject,
} from "@/lib/live/resolve-project";

describe("resolveLiveProject", () => {
  beforeEach(() => {
    mocks.getProject.mockReset();
    mocks.reloadSqlCollections.mockReset();
    mocks.flushPersistence.mockReset();
    mocks.flushPersistence.mockResolvedValue(undefined);
    mocks.persistenceDb.mockReset();
    mocks.persistenceDb.mockReturnValue(null);
    mocks.notFound.mockClear();
    mocks.connection.mockClear();
  });

  it("does not remember a miss — a forced SQL reload can recover", async () => {
    const project = { id: "p1", name: "Adventure" };
    mocks.getProject.mockReturnValueOnce(null).mockReturnValueOnce(project);
    mocks.reloadSqlCollections.mockResolvedValue(undefined);
    await expect(resolveLiveProject("p1")).resolves.toEqual(project);
    expect(mocks.connection).toHaveBeenCalled();
    expect(mocks.reloadSqlCollections).toHaveBeenCalledWith(expect.any(Set), {
      force: true,
    });
  });

  it("retries SQL on every miss — never caches not-found across workers", async () => {
    mocks.getProject.mockReturnValue(null);
    mocks.reloadSqlCollections.mockResolvedValue(undefined);
    await resolveLiveProject("missing");
    const first = mocks.reloadSqlCollections.mock.calls.length;
    expect(first).toBeGreaterThanOrEqual(1);
    await resolveLiveProject("missing");
    expect(mocks.reloadSqlCollections.mock.calls.length).toBeGreaterThanOrEqual(
      first * 2
    );
    expect(
      mocks.reloadSqlCollections.mock.calls.every(
        (args) => (args[1] as { force?: boolean } | undefined)?.force === true
      )
    ).toBe(true);
  });

  it("commitLiveProject flushes then proves the row via SQL SELECT", async () => {
    const project = { id: "p1", name: "Fresh" };
    mocks.getProject.mockReturnValue(project);
    mocks.persistenceDb.mockReturnValue({
      kind: "pg",
      query: async () => ({ rows: [{ ok: 1 }] }),
    });
    await expect(commitLiveProject("p1")).resolves.toBe(true);
    expect(mocks.flushPersistence).toHaveBeenCalled();
  });

  it("commitLiveProject returns false when SQL never shows the project", async () => {
    mocks.getProject.mockReturnValue(null);
    mocks.persistenceDb.mockReturnValue({
      kind: "pg",
      query: async () => ({ rows: [] }),
    });
    await expect(commitLiveProject("missing")).resolves.toBe(false);
    expect(mocks.flushPersistence.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it("404s only after a forced reload still misses", async () => {
    mocks.getProject.mockReturnValue(null);
    mocks.reloadSqlCollections.mockResolvedValue(undefined);
    await expect(requireProjectOrNotFound("missing")).rejects.toThrow(
      "NEXT_NOT_FOUND"
    );
    expect(mocks.connection).toHaveBeenCalled();
    expect(mocks.reloadSqlCollections).toHaveBeenCalled();
    expect(mocks.notFound).toHaveBeenCalledTimes(1);
  });

  it("404s when the session is not on the project", async () => {
    mocks.getProject.mockReturnValue({ id: "p1", name: "Hidden" });
    await expect(
      requireProjectOrNotFound("p1", {
        sub: "viewer-user",
        role_name: "Viewer",
        role_id: ROLE_IDS.Viewer,
      })
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.notFound).toHaveBeenCalled();
  });

  it("lets org Admin open a project they are not on", async () => {
    const project = { id: "p1", name: "Adventure" };
    mocks.getProject.mockReturnValue(project);
    await expect(
      requireProjectOrNotFound("p1", {
        sub: "admin-user",
        role_name: "Admin",
        role_id: ROLE_IDS.Admin,
      })
    ).resolves.toEqual(project);
    expect(mocks.notFound).not.toHaveBeenCalled();
  });
});
