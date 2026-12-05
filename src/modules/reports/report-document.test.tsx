import { randomUUID } from "node:crypto";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { createCostCode, upsertBudgetLine } from "@/modules/budget/store";
import { addTimesheetEntry, setTimesheetStatus } from "@/modules/field/timesheets";
import { createMeetingNote } from "@/modules/notes/store";
import { createProjectFromWizard } from "@/modules/projects/store";
import { buildProjectReport } from "@/modules/reports/build";
import { ReportDocument } from "@/modules/reports/report-document";
import type { ProjectReportData } from "@/modules/reports/types";
import { addAssignment, addResource } from "@/modules/schedule/import/store";
import { addStatusUpdate, createTask, updateTask } from "@/modules/tasks/store";

const period = { from: "2026-11-16", to: "2026-11-22" };
const now = new Date("2026-11-25T12:00:00Z");
const actor = { id: "u-doc", name: "Doc Tester" };
const meta = { runId: "run-1", narrative: "", notes: "", textUpdatedAt: null, textUpdatedBy: null };

function render(d: ProjectReportData) {
  return renderToStaticMarkup(
    <ReportDocument data={d} meta={meta} mode="screen" csvHref={(t) => `/csv/${t}`} />
  );
}

describe("report document", () => {
  it("draws the deadline, hours, at-risk reason, schedule cost and note action tables", () => {
    const p = createProjectFromWizard({ org_id: DEMO_ORG_ID, code: "DOC-ALL", name: "Doc", creator: actor }).project;
    const base = { org_id: DEMO_ORG_ID, project_id: p.id };
    const code = createCostCode({ org_id: DEMO_ORG_ID, code: "DOC-01", name: "Lifting" });
    upsertBudgetLine({ ...base, cost_code_id: code.id, original_amount_base: 3000 });
    const resourceId = randomUUID();
    addResource({
      id: resourceId,
      ...base,
      msp_uid: null,
      name: "Tower crane",
      type: "work",
      user_id: null,
      calendar_id: null,
      max_units: 1,
      standard_rate: 50,
      cost_code_id: code.id,
    });
    const lift = createTask({ ...base, title: "Lift beams", start_date: "2026-11-16", end_date: "2026-11-27", deadline: "2026-11-24" });
    addAssignment({ id: randomUUID(), ...base, task_id: lift.id, resource_id: resourceId, units: 1, work_hours: 80 });
    addStatusUpdate({ task: lift, pulse: "at_risk", summary: "Wind holds", author: actor });
    updateTask(lift.id, { at_risk: true });
    const e = addTimesheetEntry({
      ...base,
      created_by: actor.name,
      created_by_id: actor.id,
      work_date: "2026-11-17",
      kind: "labour",
      name: "Tower crane",
      trade: "Crane",
      task_id: lift.id,
      hours: 7,
      overtime_hours: 0,
      rate: null,
      notes: "",
    });
    setTimesheetStatus([e.id], "approved", actor.name);
    createMeetingNote({ ...base, title: "Weekly", meeting_date: "2026-11-19", actor, body: "- [ ] Check anemometer" });

    const html = render(buildProjectReport({ projectId: p.id, period, generatedBy: "Tester", now }));
    expect(html).toContain('data-testid="report-deadlines"');
    expect(html).toContain('href="/csv/deadlines"');
    expect(html).toContain("after its deadline");
    expect(html).toContain('data-testid="report-hours"');
    expect(html).toContain('href="/csv/hours"');
    expect(html).toContain("Tower crane");
    expect(html).toContain("<th>Why</th>");
    expect(html).toContain("<b>At risk</b>: Wind holds");
    // 80 h × TT$50 on the Lifting line.
    expect(html).toContain("Schedule cost</th>");
    expect(html).toMatch(/DOC-01 Lifting[\s\S]*?4,000\.00/);
    expect(html).toContain('data-testid="report-schedule-cost"');
    expect(html).toContain("Check anemometer");
    expect(html).toContain("notes · ");
  });

  it("still draws a report saved before 1.17 (no new fields)", () => {
    const p = createProjectFromWizard({ org_id: DEMO_ORG_ID, code: "DOC-OLD", name: "Old", creator: actor }).project;
    const t = createTask({
      org_id: DEMO_ORG_ID,
      project_id: p.id,
      title: "Old flagged",
      start_date: "2026-11-16",
      end_date: "2026-11-30",
    });
    updateTask(t.id, { at_risk: true });
    const d = buildProjectReport({ projectId: p.id, period, generatedBy: "Tester", now });
    const legacy = structuredClone(d);
    delete legacy.schedule.deadlines;
    delete legacy.schedule.hours;
    delete legacy.cost.scheduleCost;
    for (const r of legacy.schedule.atRisk ?? []) delete r.risk;
    const html = render(legacy);
    expect(html).toContain("Old flagged");
    expect(html).not.toContain("<th>Why</th>");
    expect(html).not.toContain("report-deadlines");
    expect(html).not.toContain("Schedule cost</th>");
  });
});
