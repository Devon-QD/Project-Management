import { describe, expect, it } from "vitest";

import {
  addTimesheetEntry,
  entryCost,
  listTimesheetEntries,
  setTimesheetStatus,
  timesheetTotals,
  updateTimesheetEntry,
  weekStart,
} from "@/modules/field/timesheets";

const base = {
  org_id: "org",
  project_id: "p-ts-test",
  created_by: "Sara Site",
  created_by_id: "u1",
  trade: "Mason",
  task_id: null,
  overtime_hours: 0,
  rate: 50,
  notes: "",
};

describe("timesheets", () => {
  it("costs overtime at 1.5× and leaves unpriced rows out of cost", () => {
    expect(entryCost({ hours: 8, overtime_hours: 2, rate: 50 })).toBe(550);
    expect(entryCost({ hours: 8, overtime_hours: 0, rate: null })).toBeNull();
  });

  it("rolls up hours, cost, headcount and trades for the week", () => {
    const a = addTimesheetEntry({ ...base, work_date: "2026-03-02", kind: "labour", name: "Joel", hours: 8, overtime_hours: 2 });
    addTimesheetEntry({ ...base, work_date: "2026-03-02", kind: "labour", name: "Ria", hours: 8 });
    addTimesheetEntry({ ...base, work_date: "2026-03-03", kind: "equipment", name: "CAT 320", trade: "Excavator", hours: 6, rate: null });
    addTimesheetEntry({ ...base, work_date: "2026-03-10", kind: "labour", name: "Next week", hours: 8 });
    const week = listTimesheetEntries("p-ts-test", { from: "2026-03-02", to: "2026-03-08" });
    expect(week).toHaveLength(3);
    const t = timesheetTotals(week);
    expect(t).toMatchObject({ labourHours: 16, overtimeHours: 2, equipmentHours: 6, cost: 950, unpriced: 1 });
    expect(t.headcountByDay).toEqual({ "2026-03-02": 2 });
    expect(t.byTrade[0]).toMatchObject({ trade: "Mason", hours: 18 });

    setTimesheetStatus([a.id], "approved", "PM");
    expect(a).toMatchObject({ status: "approved", approved_by: "PM" });
    setTimesheetStatus([a.id], "rejected", "PM");
    updateTimesheetEntry(a.id, { hours: 7 });
    expect(a.status).toBe("draft");
  });

  it("weeks start on Monday", () => {
    expect(weekStart("2026-03-04")).toBe("2026-03-02");
    expect(weekStart("2026-03-08")).toBe("2026-03-02");
  });
});
