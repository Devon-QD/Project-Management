import {
  addCostEntry,
  deleteCostEntry,
  listCostEntries,
} from "@/modules/budget/cost-entries";
import { entryCost, type TimesheetEntry } from "@/modules/field/timesheet-math";

/** Post approved hours to the budget, once per timesheet row. */
export function postTimesheetCosts(rows: TimesheetEntry[], costCodeId: string) {
  let posted = 0;
  let unpriced = 0;
  for (const r of rows) {
    const amount = entryCost(r);
    if (!amount) {
      unpriced += 1;
      continue;
    }
    if (listCostEntries(r.project_id).some((e) => e.timesheet_id === r.id)) continue;
    addCostEntry({
      org_id: r.org_id,
      project_id: r.project_id,
      cost_code_id: costCodeId,
      amount_base: amount,
      description: `${r.kind === "equipment" ? "Plant" : "Labour"}: ${r.name}, ${r.hours + r.overtime_hours} h`,
      entry_date: r.work_date,
      po_id: null,
      timesheet_id: r.id,
    });
    posted += 1;
  }
  return { posted, unpriced };
}

/** Take the cost back out when a timesheet is reopened. */
export function removeTimesheetCosts(rows: TimesheetEntry[]) {
  const ids = new Set(rows.map((r) => r.id));
  for (const projectId of new Set(rows.map((r) => r.project_id))) {
    for (const e of [...listCostEntries(projectId)]) {
      if (e.timesheet_id && ids.has(e.timesheet_id)) deleteCostEntry(e.id);
    }
  }
}

/** The code the last timesheet was posted to, to offer again. */
export function lastTimesheetCostCode(projectId: string) {
  return (
    listCostEntries(projectId)
      .filter((e) => e.timesheet_id)
      .sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""))[0]?.cost_code_id ?? ""
  );
}
