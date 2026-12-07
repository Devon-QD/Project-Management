import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { generateOccurrences, occurrenceTitle, type RecurrencePattern } from "@/lib/schedule/recurrence";
import { createCostCode } from "@/modules/budget/store";
import { addTimesheetEntry, setTimesheetStatus } from "@/modules/field/timesheets";
import { createMeetingNote } from "@/modules/notes/store";
import { createProjectFromWizard } from "@/modules/projects/store";
import { buildProjectReport } from "@/modules/reports/build";
import { csvTablesFor, includedBlocks } from "@/modules/reports/coverage";
import { reportTableCsv } from "@/modules/reports/csv";
import { generateNarrative } from "@/modules/reports/narrative";
import { addAssignment, addResource } from "@/modules/schedule/import/store";
import { createRecurrence } from "@/modules/schedule/recurrence-store";
import {
  addStatusUpdate,
  closeEpisode,
  createTask,
  openEpisode,
  patchEpisode,
  updateTask,
} from "@/modules/tasks/store";

// Monday to Sunday; the status date is the Wednesday after.
const period = { from: "2026-11-16", to: "2026-11-22" };
const now = new Date("2026-11-25T12:00:00Z");
const actor = { id: "u-rpt", name: "Report Tester" };

function project(code: string) {
  return createProjectFromWizard({
    org_id: DEMO_ORG_ID,
    code,
    name: code,
    creator: actor,
  }).project;
}

function report(projectId: string) {
  return buildProjectReport({ projectId, period, generatedBy: "Tester", now });
}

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

describe("report: features since 1.5", () => {
  it("lists deadlines that are late, coming up, or met or missed in the period (1.15)", () => {
    const p = project("RPT-DL");
    const base = { org_id: DEMO_ORG_ID, project_id: p.id };
    createTask({ ...base, title: "Late slab", start_date: "2026-11-16", end_date: "2026-11-27", deadline: "2026-11-24" });
    createTask({ ...base, title: "Upcoming walls", start_date: "2026-11-23", end_date: "2026-12-01", deadline: "2026-12-04" });
    createTask({
      ...base,
      title: "Missed footings",
      start_date: "2026-11-10",
      end_date: "2026-11-18",
      actual_finish: "2026-11-18",
      status: "done",
      deadline: "2026-11-17",
    });
    createTask({ ...base, title: "Far roof", start_date: "2027-01-04", end_date: "2027-02-01", deadline: "2027-03-01" });
    createTask({ ...base, title: "No deadline", start_date: "2026-11-16", end_date: "2026-11-20" });

    const d = report(p.id);
    const byTitle = new Map((d.schedule.deadlines ?? []).map((x) => [x.title, x]));
    expect([...byTitle.keys()]).toEqual(["Late slab", "Missed footings", "Upcoming walls"]);
    expect(byTitle.get("Late slab")).toMatchObject({ state: "late", deadline: "2026-11-24", source: "task" });
    expect(byTitle.get("Late slab")!.text).toMatch(/after its deadline/);
    expect(byTitle.get("Missed footings")).toMatchObject({ state: "missed", finish: "2026-11-18" });
    expect(byTitle.get("Upcoming walls")!.state).toBe("early");

    expect(includedBlocks(d)).toContain("schedule");
    expect(csvTablesFor(d).map((t) => t.key)).toContain("deadlines");
    const csv = reportTableCsv(d, "deadlines");
    expect(csv).toMatch(/"Late slab"/);
    expect(csv).toMatch(/"Missed"/);
    expect(generateNarrative(d)).toMatch(/1 task late against its deadline \(Late slab\)/);
  });

  it("counts an open task whose deadline has passed as late", () => {
    const p = project("RPT-DL2");
    createTask({
      org_id: DEMO_ORG_ID,
      project_id: p.id,
      title: "Stalled",
      start_date: "2026-11-09",
      end_date: "2026-11-13",
      deadline: "2026-11-19",
    });
    const [row] = report(p.id).schedule.deadlines ?? [];
    expect(row).toMatchObject({ title: "Stalled", state: "late" });
    expect(row!.text).toMatch(/deadline passed/);
  });

  it("says why each at-risk task is flagged (1.11 status pulses)", () => {
    const p = project("RPT-RISK");
    const base = { org_id: DEMO_ORG_ID, project_id: p.id, start_date: "2026-11-16", end_date: "2026-11-30" };
    const blocked = createTask({ ...base, title: "Steel erection" });
    const late = createTask({ ...base, title: "Glazing" });
    addStatusUpdate({ task: blocked, pulse: "blocked", summary: "Waiting on steel delivery", author: actor });
    updateTask(blocked.id, { at_risk: true });
    updateTask(late.id, { at_risk: true });

    const atRisk = report(p.id).schedule.atRisk ?? [];
    expect(atRisk.find((t) => t.title === "Steel erection")?.risk).toMatchObject({
      label: "Blocked",
      note: "Waiting on steel delivery",
      by: "Report Tester",
    });
    expect(atRisk.find((t) => t.title === "Glazing")?.risk).toMatchObject({ label: "Late delivery", note: null });
  });

  it("shows planned against actual hours, and schedule cost by cost code (1.16, 1.7)", () => {
    const p = project("RPT-HRS");
    const code = createCostCode({ org_id: DEMO_ORG_ID, code: "RPT-03", name: "Concrete" });
    const resourceId = randomUUID();
    addResource({
      id: resourceId,
      org_id: DEMO_ORG_ID,
      project_id: p.id,
      msp_uid: null,
      name: "Crane crew",
      type: "work",
      user_id: null,
      calendar_id: null,
      max_units: 1,
      standard_rate: 100,
      cost_code_id: code.id,
    });
    const task = createTask({
      org_id: DEMO_ORG_ID,
      project_id: p.id,
      title: "Lift precast",
      start_date: "2026-11-16",
      end_date: "2026-11-20",
    });
    addAssignment({
      id: randomUUID(),
      org_id: DEMO_ORG_ID,
      project_id: p.id,
      task_id: task.id,
      resource_id: resourceId,
      units: 1,
      work_hours: 40,
    });
    const sheet = { org_id: DEMO_ORG_ID, project_id: p.id, created_by: actor.name, created_by_id: actor.id };
    const booked = { kind: "labour" as const, trade: "Crane", task_id: task.id, overtime_hours: 0, rate: null, notes: "" };
    const mine = addTimesheetEntry({ ...sheet, ...booked, work_date: "2026-11-17", name: "Crane crew", hours: 6 });
    const other = addTimesheetEntry({ ...sheet, ...booked, work_date: "2026-11-18", name: "Day labourer", hours: 2 });
    const draft = addTimesheetEntry({ ...sheet, ...booked, work_date: "2026-11-19", name: "Crane crew", hours: 5 });
    setTimesheetStatus([mine.id, other.id], "approved", actor.name);
    expect(draft.status).toBe("draft");

    const d = report(p.id);
    const hours = d.schedule.hours!;
    expect(hours.rows).toEqual([
      { resourceName: "Crane crew", plannedHours: 40, actualHours: 6, plannedCost: 4000, overDays: 0 },
    ]);
    expect(hours.unmatchedActualHours).toBe(2);
    expect(reportTableCsv(d, "hours")).toMatch(/"Crane crew","40","6","-34","4000","0"/);
    expect(reportTableCsv(d, "hours")).toMatch(/"Booked under other names","","2"/);

    expect(d.cost.scheduleCost).toMatchObject({ total: 4000, noBudgetLine: 4000, uncoded: 0 });
    expect(d.cost.scheduleCost!.byCostCodeId[code.id]).toBe(4000);
    expect(includedBlocks(d)).toContain("cost");
  });

  it("lists checklist lines from meeting notes as action items (1.14)", () => {
    const p = project("RPT-NOTES");
    const done = createTask({
      org_id: DEMO_ORG_ID,
      project_id: p.id,
      title: "Order rebar",
      start_date: "2026-11-16",
      end_date: "2026-11-17",
      status: "done",
      actual_finish: "2026-11-17",
    });
    createMeetingNote({
      org_id: DEMO_ORG_ID,
      project_id: p.id,
      title: "Site meeting 18 Nov",
      meeting_date: "2026-11-18",
      actor,
      body: [
        "## Actions",
        "- [ ] Book the crane @[Sam Lee](u-sam) by Friday",
        "- [x] Confirm pour date",
        `- [ ] Order rebar [task](/projects/${p.id}/tasks?task=${done.id})`,
        "```",
        "- [ ] not an action (code block)",
        "```",
      ].join("\n"),
    });
    createMeetingNote({
      org_id: DEMO_ORG_ID,
      project_id: p.id,
      title: "Kick-off",
      meeting_date: "2026-10-01",
      actor,
      body: "- [x] Closed long ago\n- [ ] Still open from kick-off",
    });

    const d = report(p.id);
    const notes = d.actionItems.filter((a) => a.source === "note");
    expect(notes.map((a) => [a.item, a.open, a.task])).toEqual([
      ["Book the crane @Sam Lee by Friday", true, null],
      ["Still open from kick-off", true, null],
      ["Confirm pour date", false, null],
      ["Order rebar", false, "Order rebar"],
    ]);
    expect(includedBlocks(d)).toContain("risks");
    expect(reportTableCsv(d, "risks")).toBeTypeOf("string");
  });

  it("lists recurring tasks: done in the period, overdue and next (1.18)", () => {
    const p = project("RPT-REC");
    const occ = makeSeries(p.id, "Site meeting", TUESDAYS);
    // 3, 10 and 17 Nov held; 24 Nov (before the status date, 25 Nov) is not.
    for (const t of occ.slice(0, 3)) updateTask(t.id, { status: "done", progress: 100 });
    // A series that is all in the future, beyond three weeks: not listed.
    makeSeries(p.id, "Quarterly review", { ...TUESDAYS, start: "2027-03-02", end: { kind: "count", count: 2 } });

    const d = report(p.id);
    expect(d.schedule.recurring).toEqual([
      {
        title: "Site meeting",
        wbs: expect.anything(),
        pattern: "Every week on Tue, 8 times",
        total: 8,
        done: 3,
        dueInPeriod: 1,
        doneInPeriod: 1,
        overdue: 1,
        overdueTitles: ["Site meeting 4"],
        upcoming: 3,
        next: { title: "Site meeting 5", date: "2026-12-01" },
      },
    ]);
    expect(includedBlocks(d)).toContain("schedule");
    expect(csvTablesFor(d).map((t) => t.key)).toContain("recurring");
    const csvText = reportTableCsv(d, "recurring");
    expect(csvText).toContain("Recurring task");
    expect(csvText).toContain("Site meeting 4");
    expect(csvText).toContain("2026-12-01");
    expect(generateNarrative(d)).toMatch(/Site meeting has 1 occurrence not done after its date/);
  });

  it("leaves the new parts out of a project that has none of them", () => {
    const p = project("RPT-NONE");
    createTask({ org_id: DEMO_ORG_ID, project_id: p.id, title: "Plain", start_date: "2026-11-16", end_date: "2026-11-20" });
    const d = report(p.id);
    expect(d.schedule.deadlines).toBeUndefined();
    expect(d.schedule.recurring).toBeUndefined();
    expect(d.schedule.hours).toBeNull();
    expect(d.cost.scheduleCost).toBeNull();
    expect(d.actionItems).toEqual([]);
    expect(csvTablesFor(d).map((t) => t.key)).not.toContain("deadlines");
  });
});

describe("at risk and blocked episodes (1.46.0)", () => {
  it("lists the period's episodes with their notes in the snapshot, the narrative and the CSV", () => {
    const p = project("EPI");
    const make = (title: string) =>
      createTask({
        org_id: DEMO_ORG_ID,
        project_id: p.id,
        title,
        start_date: "2026-11-02",
        end_date: "2026-11-30",
      });
    const steel = make("Steel erection");
    const roof = make("Roof sheeting");
    const old = make("Old issue");
    make("Never at risk");

    // Open at the end of the period, raised to Blocked, two days past its date.
    const ep1 = openEpisode({ task: steel, level: "at_risk", since: "2026-11-12", target: "2026-11-20", source: "health", actor });
    addStatusUpdate({
      task: steel,
      pulse: "at_risk",
      summary: "Steel late from the supplier",
      author: actor,
      created_at: "2026-11-12T15:00:00.000Z",
      episode: { id: ep1.id, target: "2026-11-20", kind: "open" },
    });
    addStatusUpdate({
      task: steel,
      pulse: "blocked",
      summary: "Crane down, waiting on the hire firm",
      author: actor,
      created_at: "2026-11-18T15:00:00.000Z",
      episode: { id: ep1.id, target: "2026-11-20", kind: "level" },
    });
    patchEpisode(ep1.id, { level: "blocked" });

    // Back on track inside the period.
    const ep2 = openEpisode({ task: roof, level: "at_risk", since: "2026-11-17", target: "2026-11-21", source: "health", actor });
    addStatusUpdate({
      task: roof,
      pulse: "at_risk",
      summary: "Rain",
      author: actor,
      created_at: "2026-11-17T15:00:00.000Z",
      episode: { id: ep2.id, target: "2026-11-21", kind: "open" },
    });
    closeEpisode(ep2.id, { reason: "on_track", actor, at: "2026-11-20T15:00:00.000Z" });
    addStatusUpdate({
      task: roof,
      pulse: "on_track",
      summary: "Weather cleared, sheeting resumed",
      author: actor,
      created_at: "2026-11-20T15:00:00.000Z",
      episode: { id: ep2.id, target: "2026-11-21", kind: "close" },
    });

    // Over before the period: not listed.
    const ep3 = openEpisode({ task: old, level: "at_risk", since: "2026-11-01", target: "2026-11-05", source: "health", actor });
    closeEpisode(ep3.id, { reason: "on_track", actor, at: "2026-11-06T15:00:00.000Z" });

    const d = report(p.id);
    expect(d.episodes?.map((e) => e.title)).toEqual(["Steel erection", "Roof sheeting"]);
    expect(d.episodes![0]).toMatchObject({
      level: "blocked",
      open: true,
      since: "2026-11-12",
      target: "2026-11-20",
      daysPast: 2,
      openingNote: "Steel late from the supplier",
    });
    expect(d.episodes![0]!.entries.map((e) => [e.date, e.kind, e.note])).toEqual([
      ["2026-11-18", "level", "Crane down, waiting on the hire firm"],
    ]);
    expect(d.episodes![1]).toMatchObject({ open: false, closedOn: "2026-11-20", closeReason: "on_track" });
    expect(d.episodes![1]!.entries.map((e) => e.note)).toEqual(["Rain", "Weather cleared, sheeting resumed"]);

    expect(includedBlocks(d)).toContain("assessment");
    expect(csvTablesFor(d).map((t) => t.key)).toContain("episodes");
    const csv = reportTableCsv(d, "episodes");
    expect(csv).toMatch(/"Steel erection",.*"Blocked","2026-11-12","2026-11-20","0","Open","","2"/);
    expect(csv).toMatch(/Weather cleared, sheeting resumed/);
    expect(generateNarrative(d)).toMatch(
      /At risk and blocked: 2 tasks at risk or blocked during the period; 1 still open at its end, 1 past the back-on-track date/
    );
  });

  it("leaves the table and the CSV out when nothing was at risk", () => {
    const p = project("EPN");
    createTask({ org_id: DEMO_ORG_ID, project_id: p.id, title: "Calm", start_date: "2026-11-16", end_date: "2026-11-20" });
    const d = report(p.id);
    expect(d.episodes).toBeUndefined();
    expect(csvTablesFor(d).map((t) => t.key)).not.toContain("episodes");
    expect(generateNarrative(d)).not.toMatch(/At risk and blocked/);
  });
});
