import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getRun: vi.fn(),
  reloadSqlCollections: vi.fn(),
  connection: vi.fn(async () => {}),
}));

vi.mock("@/modules/reports/store", () => ({
  getRun: (...args: unknown[]) => mocks.getRun(...args),
}));
vi.mock("@/lib/persistence/sync", () => ({
  reloadSqlCollections: (...args: unknown[]) =>
    mocks.reloadSqlCollections(...args),
}));
vi.mock("next/server", () => ({
  connection: () => mocks.connection(),
}));

import { resolveLiveReportRun } from "@/modules/reports/resolve-run";

describe("resolveLiveReportRun", () => {
  beforeEach(() => {
    mocks.getRun.mockReset();
    mocks.reloadSqlCollections.mockReset();
    mocks.connection.mockClear();
  });

  it("returns RAM hit without SQL reload", async () => {
    const run = { id: "r1", project_id: "p1" };
    mocks.getRun.mockReturnValue(run);
    await expect(resolveLiveReportRun("r1")).resolves.toEqual(run);
    expect(mocks.reloadSqlCollections).not.toHaveBeenCalled();
  });

  it("force-reloads report_runs on miss until found", async () => {
    const run = { id: "r1", project_id: "p1" };
    mocks.getRun.mockReturnValueOnce(null).mockReturnValueOnce(run);
    mocks.reloadSqlCollections.mockResolvedValue(undefined);
    await expect(resolveLiveReportRun("r1")).resolves.toEqual(run);
    expect(mocks.reloadSqlCollections).toHaveBeenCalledWith(expect.any(Set), {
      force: true,
    });
  });

  it("retries on every miss — never caches not-found across workers", async () => {
    mocks.getRun.mockReturnValue(null);
    mocks.reloadSqlCollections.mockResolvedValue(undefined);
    await resolveLiveReportRun("missing");
    const first = mocks.reloadSqlCollections.mock.calls.length;
    expect(first).toBeGreaterThanOrEqual(1);
    await resolveLiveReportRun("missing");
    expect(mocks.reloadSqlCollections.mock.calls.length).toBeGreaterThanOrEqual(
      first * 2
    );
  });
});
