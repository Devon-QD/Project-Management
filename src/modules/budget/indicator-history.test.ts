import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { Queryable } from "@/lib/persistence/db";
import { INDICATOR_HISTORY_DDL } from "@/lib/persistence/indicator-history-ddl";
import { addCostEntry } from "@/modules/budget/cost-entries";
import { listIndicatorHistory, recordIndicatorHistory } from "@/modules/budget/indicator-history";
import { listCostCodes, upsertBudgetLine } from "@/modules/budget/store";
import { createProjectFromWizard } from "@/modules/projects/store";
import { createBaseline } from "@/modules/schedule/baselines";
import { createTask, listTasks } from "@/modules/tasks/store";

const ORG = "org-1";
let pg: PGlite;
let db: Queryable;

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(INDICATOR_HISTORY_DDL);
  // Runs at every start.
  await pg.exec(INDICATOR_HISTORY_DDL);
  db = pg as unknown as Queryable;
}, 60_000);
afterAll(() => pg.close());

function project(over: Record<string, unknown> = {}) {
  const { project: p } = createProjectFromWizard({
    org_id: ORG,
    name: `History ${crypto.randomUUID().slice(0, 6)}`,
    start_date: "2026-05-01",
    end_date: "2026-06-30",
    creator: { id: "u1", name: "Pat" },
  });
  return Object.assign(p, over);
}

describe("indicator history", () => {
  it("keeps each day as it was, and one row per day", async () => {
    const p = project({ status_date: "2026-05-05" });
    createTask({ org_id: ORG, project_id: p.id, title: "Work", start_date: "2026-05-01", end_date: "2026-05-10" });
    createBaseline(p.id, "Contract", listTasks(p.id));
    const code = listCostCodes()[0]!;
    upsertBudgetLine({ org_id: ORG, project_id: p.id, cost_code_id: code.id, original_amount_base: 10_000 });
    const task = listTasks(p.id)[0]!;

    task.progress = 20;
    await recordIndicatorHistory(db, "2026-05-05");
    task.progress = 30;
    await recordIndicatorHistory(db, "2026-05-05");
    addCostEntry({ org_id: ORG, project_id: p.id, cost_code_id: code.id, amount_base: 8_000, description: "Crew", entry_date: "2026-05-05", po_id: null });
    task.progress = 40;
    await recordIndicatorHistory(db, "2026-05-06");

    const rows = await listIndicatorHistory(db, p.id);
    expect(rows.map((r) => r.day)).toEqual(["2026-05-05", "2026-05-06"]);
    // No cost posted on the first day: no CPI, not 1.00.
    expect(rows[0]).toMatchObject({ cpi: null, eac: null });
    expect(rows[0]!.spi).toBeCloseTo(0.6);
    expect(rows[1]!.spi).toBeCloseTo(0.8);
    expect(rows[1]!.spi_t).toBeCloseTo(0.8);
    expect(rows[1]!.cpi).toBeCloseTo(0.5);
    expect(rows[1]!.eac).toBeCloseTo(20_000);
  });

  it("leaves out finished, deleted and empty projects", async () => {
    const work = (id: string) => createTask({ org_id: ORG, project_id: id, title: "Work", start_date: "2026-05-01", end_date: "2026-05-10" });
    const [done, gone, empty, live] = [project({ status: "completed" }), project({ deleted_at: "2026-05-01T00:00:00Z" }), project(), project()];
    for (const p of [done, gone, live]) work(p.id);
    await recordIndicatorHistory(db, "2026-05-07");
    const counts = await Promise.all([done, gone, empty, live].map(async (p) => (await listIndicatorHistory(db, p.id)).length));
    expect(counts).toEqual([0, 0, 0, 1]);
  });

  it("fails the run when nothing could be saved, so it is tried again", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(recordIndicatorHistory({ query: () => Promise.reject(new Error("down")) }, "2026-05-08")).rejects.toThrow("all");
    quiet.mockRestore();
    expect(await listIndicatorHistory(null, "x")).toEqual([]);
  });
});
