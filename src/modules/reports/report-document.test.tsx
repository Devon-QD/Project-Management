import { randomUUID } from "node:crypto";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { generateOccurrences, occurrenceTitle, type RecurrencePattern } from "@/lib/schedule/recurrence";
import { createCostCode, upsertBudgetLine } from "@/modules/budget/store";
import { addTimesheetEntry, setTimesheetStatus } from "@/modules/field/timesheets";
import { createMeetingNote } from "@/modules/notes/store";
import { createProjectFromWizard } from "@/modules/projects/store";
import { buildProjectReport } from "@/modules/reports/build";
import { generateNarrative } from "@/modules/reports/narrative";
import { ReportDocument } from "@/modules/reports/report-document";
import type { ProjectReportData } from "@/modules/reports/types";
import { addAssignment, addResource } from "@/modules/schedule/import/store";
import { createRecurrence } from "@/modules/schedule/recurrence-store";
import { setTaskSegments } from "@/modules/schedule/segments-store";
import { addStatusUpdate, createTask, updateTask } from "@/modules/tasks/store";

const period = { from: "2026-11-16", to: "2026-11-22" };
const now = new Date("2026-11-25T12:00:00Z");
const actor = { id: "u-doc", name: "Doc Tester" };
const meta = { runId: "run-1", narrative: "", notes: "", textUpdatedAt: null, textUpdatedBy: null };

/** A recurring series as "New recurring task" makes it (built-in T&T calendar). */
function makeSeries(projectId: string, title: string, pattern: RecurrencePattern) {
  const occ = generateOccurrences(pattern, null).occurrences;
  const summary = createTask({
    org_id: DEMO_ORG_ID,
    project_id: projectId,
    title,
    start_date: occ[0]!.start,
    end_date: occ[occ.length - 1]!.finish,
  });
  const rec = createRecurrence({ org_id: DEMO_ORG_ID, project_id: projectId, summary_task_id: summary.id, pattern, actor });
  updateTask(summary.id, { recurrence_id: rec.id });
  return occ.map((o) =>
    createTask({
      org_id: DEMO_ORG_ID,
      project_id: projectId,
      title: occurrenceTitle(title, o.index),
      parent_id: summary.id,
      start_date: o.start,
      end_date: o.finish,
      recurrence_id: rec.id,
      occurrence_index: o.index,
    })
  );
}

/** Tuesdays from 3 Nov 2026, 8 times: 3, 10, 17, 24 Nov and 1, 8, 15, 22 Dec. */
const TUESDAYS: RecurrencePattern = {
  frequency: "weekly",
  interval: 1,
  weekdays: [2],
  start: "2026-11-03",
  end: { kind: "count", count: 8 },
  durationDays: 1,
  nonWorking: "next",
};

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
    const walks = makeSeries(p.id, "Safety walk", TUESDAYS);
    updateTask(walks[2]!.id, { status: "done", progress: 100 });
    // A split task paused Thu 26 – Fri 27 Nov for the crane, by levelling.
    const clad = createTask({ ...base, title: "Clad level 3", start_date: "2026-11-23", end_date: "2026-12-02" });
    setTaskSegments(clad, [
      { start: "2026-11-23", finish: "2026-11-25" },
      { start: "2026-11-30", finish: "2026-12-02", reason: "Tower crane on 'Lift beams'", source: "leveling" },
    ]);

    const html = render(buildProjectReport({ projectId: p.id, period, generatedBy: "Tester", now }));
    expect(html).toContain('data-testid="report-recurring"');
    expect(html).toContain('href="/csv/recurring"');
    expect(html).toContain("Every week on Tue, 8 times · 1 of 8 done");
    expect(html).toContain("1 of 1 done");
    expect(html).toContain("Safety walk 1, Safety walk 2, Safety walk 4");
    expect(html).toContain("Safety walk 5");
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
    // Paused tasks: the pause, its working days and why.
    expect(html).toContain('data-testid="report-pauses"');
    expect(html).toContain('href="/csv/pauses"');
    expect(html).toMatch(/Clad level 3[\s\S]*?2 working days[\s\S]*?Tower crane on &#x27;Lift beams&#x27;[\s\S]*?by resource levelling/);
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
    delete legacy.schedule.recurring;
    delete legacy.schedule.pauses;
    delete legacy.schedule.hours;
    delete legacy.cost.scheduleCost;
    for (const r of legacy.schedule.atRisk ?? []) delete r.risk;
    const html = render(legacy);
    expect(html).toContain("Old flagged");
    expect(html).not.toContain("<th>Why</th>");
    expect(html).not.toContain("report-deadlines");
    expect(html).not.toContain("report-recurring");
    expect(html).not.toContain("report-pauses");
    expect(html).not.toContain("Schedule cost</th>");
  });

  it("prints the four pages, the appendix, or both", () => {
    const p = createProjectFromWizard({ org_id: DEMO_ORG_ID, code: "DOC-PART", name: "Parts", creator: actor }).project;
    createTask({ org_id: DEMO_ORG_ID, project_id: p.id, title: "Pour slab", start_date: "2026-11-16", end_date: "2026-11-30" });
    const d = buildProjectReport({ projectId: p.id, period, generatedBy: "Tester", now });
    const print = (part: "report" | "appendix" | "all", over: Partial<typeof meta> | object = {}) =>
      renderToStaticMarkup(<ReportDocument data={d} meta={{ ...meta, ...over }} mode="print" part={part} />);
    const pages = (html: string) => html.match(/data-report-page=/g)?.length ?? 0;
    expect(pages(print("report"))).toBe(4);
    expect(print("report")).not.toContain("data-report-appendix");
    expect(pages(print("appendix"))).toBe(0);
    expect(print("appendix")).toContain("Pour slab");
    expect(pages(print("all"))).toBe(4);
    expect(print("all")).toContain("data-report-appendix");

    // Generated words stay in the appendix; what the team wrote is on page 4.
    expect(print("report", { narrative: generateNarrative(d) })).not.toContain("From the project team");
    const written = print("report", { narrative: "Access was opened on Monday.", textUpdatedAt: "2026-11-25T12:00:00Z" });
    expect(written).toMatch(/From the project team[\s\S]*Access was opened on Monday\./);
  });
});
