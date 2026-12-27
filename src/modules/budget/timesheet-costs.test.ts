import { describe, expect, it } from "vitest";

import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { listCostEntries } from "@/modules/budget/cost-entries";
import { costEntryDeleteBlock } from "@/modules/budget/line-guards";
import { listCostCodes } from "@/modules/budget/store";
import { projectLedger } from "@/modules/budget/ledger";
import {
  lastTimesheetCostCode,
  postTimesheetCosts,
  removeTimesheetCosts,
} from "@/modules/budget/timesheet-costs";
import { addTimesheetEntry } from "@/modules/field/timesheets";

describe("approved hours in the budget", () => {
  it("posts each row once and takes it back out on reopen", () => {
    ensureDemoSeed();
    const code = listCostCodes()[0]!.id;
    const row = (rate: number | null) =>
      addTimesheetEntry({
        org_id: DEMO_ORG_ID,
        project_id: DEMO_PROJECT_ID,
        work_date: "2026-12-01",
        kind: "labour",
        name: "Gang A",
        trade: "Mason",
        task_id: null,
        hours: 8,
        overtime_hours: 2,
        rate,
        notes: "",
        created_by: "T",
        created_by_id: "t",
      });
    const rows = [row(50), row(null)];
    const actual = () => projectLedger(DEMO_PROJECT_ID).totals.actual;
    const before = actual();

    expect(postTimesheetCosts(rows, code)).toEqual({ posted: 1, unpriced: 1 });
    expect(actual() - before).toBe(550);
    expect(postTimesheetCosts(rows, code).posted).toBe(0);
    expect(actual() - before).toBe(550);
    expect(lastTimesheetCostCode(DEMO_PROJECT_ID)).toBe(code);
    const entry = listCostEntries(DEMO_PROJECT_ID).find((e) => e.timesheet_id === rows[0]!.id)!;
    expect(costEntryDeleteBlock(entry)).toMatch(/timesheet/);

    removeTimesheetCosts(rows);
    expect(actual()).toBe(before);
  });
});
