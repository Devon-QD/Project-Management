/**
 * Schedule checks on real imports (1.50.0): each import stores the 14
 * checks on the updated schedule and what changed since the schedule
 * before it, and the wizard gets a one-line summary.
 */
import { describe, expect, it } from "vitest";

import { createProjectFromWizard } from "@/modules/projects/store";
import { applyCanonical } from "@/modules/schedule/import/apply";
import { diffScheduleImport } from "@/modules/schedule/import/diff";
import { defaultAcceptedIds } from "@/modules/schedule/import/match-diff-types";
import { parseMspProject } from "@/modules/schedule/import/msp-xml";
import { applyScheduleDiffSelection } from "@/modules/schedule/import/selective-apply";
import { lastImportBatch } from "@/modules/schedule/import/store";
import { runScheduleChecks } from "@/modules/schedule/quality/checks";
import { scheduleSnapshot } from "@/modules/schedule/quality/snapshot";
import { parseUpdateReview } from "@/modules/schedule/quality/types";
import { listTasks } from "@/modules/tasks/store";

const ACTOR = { id: "user-1", name: "Pat" };
const MSP_NS = "http://schemas.microsoft.com/project";

type Row = {
  uid: number;
  name: string;
  start: string;
  finish: string;
  /** Predecessor UIDs (finish-to-start). */
  after?: number[];
  pct?: number;
  actualStart?: string;
  actualFinish?: string;
  baseline?: [string, string];
  /** MSP ConstraintType number and date. */
  constraint?: [number, string];
  milestone?: boolean;
};

function xml(rows: Row[], statusDate: string) {
  const tasks = rows
    .map((r) => {
      const links = (r.after ?? [])
        .map((p) => `<PredecessorLink><PredecessorUID>${p}</PredecessorUID><Type>1</Type><LinkLag>0</LinkLag></PredecessorLink>`)
        .join("");
      return `    <Task>
      <UID>${r.uid}</UID><ID>${r.uid}</ID>
      <Name>${r.name}</Name>
      <OutlineLevel>1</OutlineLevel>
      <WBS>${r.uid}</WBS>
      <Start>${r.start}T08:00:00</Start>
      <Finish>${r.finish}T${r.milestone ? "08:00:00" : "17:00:00"}</Finish>
      ${r.milestone ? "<Milestone>1</Milestone><Duration>PT0H0M0S</Duration>" : ""}
      <PercentComplete>${r.pct ?? 0}</PercentComplete>
      ${r.actualStart ? `<ActualStart>${r.actualStart}T08:00:00</ActualStart>` : ""}
      ${r.actualFinish ? `<ActualFinish>${r.actualFinish}T17:00:00</ActualFinish>` : ""}
      ${r.constraint ? `<ConstraintType>${r.constraint[0]}</ConstraintType><ConstraintDate>${r.constraint[1]}T08:00:00</ConstraintDate>` : ""}
      ${links}
      ${r.baseline ? `<Baseline><Number>0</Number><Start>${r.baseline[0]}T08:00:00</Start><Finish>${r.baseline[1]}T17:00:00</Finish></Baseline>` : ""}
    </Task>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="${MSP_NS}">
  <Name>Checks</Name>
  <CalendarUID>1</CalendarUID>
  <MinutesPerDay>480</MinutesPerDay>
  <StatusDate>${statusDate}T17:00:00</StatusDate>
  <Calendars>
    <Calendar><UID>1</UID><Name>Standard</Name><IsBaseCalendar>1</IsBaseCalendar></Calendar>
  </Calendars>
  <Tasks>
${tasks}
  </Tasks>
</Project>`;
}

/** Weekdays in 2027 from Mon 4 Jan: six one-week tasks in a chain, all on plan. */
const V1: Row[] = [
  { uid: 1, name: "Start", start: "2027-01-04", finish: "2027-01-04", pct: 100, actualStart: "2027-01-04", actualFinish: "2027-01-04", baseline: ["2027-01-04", "2027-01-04"] },
  { uid: 2, name: "Site set-up", start: "2027-01-04", finish: "2027-01-08", after: [1], pct: 100, actualStart: "2027-01-04", actualFinish: "2027-01-08", baseline: ["2027-01-04", "2027-01-08"] },
  { uid: 3, name: "Excavate", start: "2027-01-11", finish: "2027-01-15", after: [2], baseline: ["2027-01-11", "2027-01-15"] },
  { uid: 4, name: "Footings", start: "2027-01-18", finish: "2027-01-22", after: [3], baseline: ["2027-01-18", "2027-01-22"] },
  { uid: 5, name: "Slab", start: "2027-01-25", finish: "2027-01-29", after: [4], baseline: ["2027-01-25", "2027-01-29"] },
  { uid: 6, name: "Frame", start: "2027-02-01", finish: "2027-02-05", after: [5], baseline: ["2027-02-01", "2027-02-05"] },
  { uid: 7, name: "Finish", start: "2027-02-05", finish: "2027-02-05", after: [6], baseline: ["2027-02-05", "2027-02-05"] },
];
for (const r of V1) if (r.name === "Start" || r.name === "Finish") r.milestone = true;

/**
 * Update 2 (status date 15 Jan): Excavate slipped a week, Site set-up's
 * actual start was rewritten, Slab lost its link to Frame (a dangling task),
 * and Frame got a Must finish on date.
 */
const V2: Row[] = V1.map((r) => {
  switch (r.uid) {
    case 2:
      return { ...r, actualStart: "2027-01-05" };
    case 3:
      return { ...r, finish: "2027-01-22", pct: 40, actualStart: "2027-01-11" };
    case 4:
      return { ...r, start: "2027-01-25", finish: "2027-01-29" };
    case 5:
      return { ...r, start: "2027-02-01", finish: "2027-02-05" };
    case 6:
      return { ...r, after: [4], start: "2027-02-01", finish: "2027-02-05", constraint: [3, "2027-02-05"] };
    default:
      return r;
  }
});

let n = 0;
function project() {
  n += 1;
  return createProjectFromWizard({ org_id: "org-1", name: `Checks ${n}`, creator: ACTOR }).project;
}

describe("checks stored with each import", () => {
  it("the first import has checks and nothing to compare", () => {
    const p = project();
    const res = applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "v1.xml",
      actor: ACTOR,
      parsed: parseMspProject(xml(V1, "2027-01-08")),
    });
    const review = parseUpdateReview(lastImportBatch(p.id)!.update_review)!;
    expect(review).not.toBeNull();
    expect(review.checksBefore).toBeNull();
    expect(review.checks.statusDate).toBe("2027-01-08");
    expect(review.checks.statusDateFrom).toBe("update");
    expect(review.checks.baselineName).toBe("Baseline");
    const status = Object.fromEntries(review.checks.checks.map((c) => [c.id, c.status]));
    expect(status.logic).toBe("pass");
    expect(status.invalid_dates).toBe("pass");
    expect(status.critical_path_test).toBe("pass");
    expect(status.bei).toBe("pass");
    expect(status.missed_tasks).toBe("pass");
    expect(status.cpli).toBe("pass");
    expect(res.checks).toMatchObject({ failed: 0, passedBefore: null, broke: [] });
  });

  it("an update stores what it changed and which checks it broke (full Match)", () => {
    const p = project();
    applyCanonical({ org_id: "org-1", project_id: p.id, filename: "v1.xml", actor: ACTOR, parsed: parseMspProject(xml(V1, "2027-01-08")), mode: "match" });
    const res = applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "v2.xml",
      actor: ACTOR,
      parsed: parseMspProject(xml(V2, "2027-01-15")),
      mode: "match",
    });
    const review = parseUpdateReview(lastImportBatch(p.id)!.update_review)!;
    expect(review.statusDateBefore).toBe("2027-01-08");
    expect(review.statusDateAfter).toBe("2027-01-15");
    expect(review.checksBefore).toHaveLength(14);
    expect(review.actualsChanged).toEqual([
      expect.objectContaining({ name: "Site set-up", field: "start", before: "2027-01-04", after: "2027-01-05" }),
    ]);
    expect(review.links.removed).toBe(1);
    expect(review.links.added).toBe(1);
    expect(review.constraints.items).toEqual([
      expect.objectContaining({ name: "Frame", before: null, after: "Must finish on 2027-02-05" }),
    ]);
    const after = Object.fromEntries(review.checks.checks.map((c) => [c.id, c]));
    // Slab has no successor now: 1 of 5 unfinished tasks.
    expect(after.logic).toMatchObject({ status: "fail", count: 1 });
    expect(after.logic!.tasks[0]).toMatchObject({ name: "Slab", detail: "No successor" });
    expect(after.hard_constraints).toMatchObject({ status: "fail", count: 1 });
    // Excavate was due 15 Jan in the baseline and isn't finished.
    expect(after.missed_tasks).toMatchObject({ status: "fail" });
    expect(after.missed_tasks!.tasks.map((t) => t.name)).toContain("Excavate");
    // Frame's Must finish on date pins the finish: a delay no longer reaches it.
    expect(after.critical_path_test).toMatchObject({ status: "fail" });
    // 2 of the 3 tasks due by 15 Jan are finished: BEI 0.67.
    expect(after.bei).toMatchObject({ status: "fail", result: "0.67" });
    expect(res.checks!.broke).toEqual([
      "Missing logic",
      "Hard constraints",
      "Missed tasks",
      "Critical path test",
      "Baseline execution index",
    ]);
    expect(res.checks!.actualsChanged).toBe(1);
  });

  it("a selected Match apply stores the review too", () => {
    const p = project();
    applyCanonical({ org_id: "org-1", project_id: p.id, filename: "v1.xml", actor: ACTOR, parsed: parseMspProject(xml(V1, "2027-01-08")), mode: "match" });
    const parsed = parseMspProject(xml(V2, "2027-01-15"));
    const diff = diffScheduleImport({ projectId: p.id, parsed });
    const res = applyScheduleDiffSelection({
      org_id: "org-1",
      project_id: p.id,
      filename: "v2.xml",
      actor: ACTOR,
      parsed,
      diff,
      selection: { mode: "accept_selected", changeIds: defaultAcceptedIds(diff) },
    });
    expect(res.checks).not.toBeNull();
    const review = parseUpdateReview(lastImportBatch(p.id)!.update_review)!;
    expect(review.checksBefore).toHaveLength(14);
    expect(review.actualsChangedCount).toBe(1);
  });

  it("the check on the schedule as it stands uses the project's status date", () => {
    const p = project();
    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "v1.xml",
      actor: ACTOR,
      parsed: parseMspProject(xml(V1, "2027-01-08")),
      mode: "match",
    });
    const snap = scheduleSnapshot(p.id);
    expect(snap.tasks).toHaveLength(listTasks(p.id).length);
    expect(snap.links).toHaveLength(6);
    expect(snap.finish).toBe("2027-02-05");
    expect(snap.baselineFinish).toBe("2027-02-05");
    const r = runScheduleChecks(snap);
    expect(r.checks).toHaveLength(14);
    expect(r.critical).toBeGreaterThan(0);
  });
});
