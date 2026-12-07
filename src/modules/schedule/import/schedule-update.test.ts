/**
 * Schedule updates (1.49.0): a new version of a schedule that is already
 * loaded, handled the way updates are handled in practice.
 * - Tasks pair by the file's task ID (Project's Unique ID) first, so a task
 *   inserted in Project no longer takes over the next task's place.
 * - Tasks made in this app are not ticked for removal.
 * - One side owns progress: "app" keeps % complete and actual dates entered
 *   here; the choice is remembered per project.
 * - Each update has a number and a data date; a matched update whose progress
 *   comes from the file moves the project's status date, and Undo puts it back.
 */
import { describe, expect, it } from "vitest";

import { createProjectFromWizard, getProject } from "@/modules/projects/store";
import {
  applyCanonical,
  createTaskMatcher,
  undoLastImport,
} from "@/modules/schedule/import/apply";
import { parseCsvSchedule } from "@/modules/schedule/import/csv-schedule";
import { diffScheduleImport } from "@/modules/schedule/import/diff";
import { defaultAcceptedIds } from "@/modules/schedule/import/match-diff-types";
import { parseMspProject } from "@/modules/schedule/import/msp-xml";
import { parseP6Xer, sampleP6Xer } from "@/modules/schedule/import/p6-xer";
import { parseP6Xml } from "@/modules/schedule/import/p6-xml";
import { applyScheduleDiffSelection } from "@/modules/schedule/import/selective-apply";
import { lastImportBatch } from "@/modules/schedule/import/store";
import {
  addComment,
  createTask,
  listTasks,
  updateTask,
  type Task,
} from "@/modules/tasks/store";

type Row = {
  uid: number;
  wbs: string;
  name: string;
  start: string;
  finish: string;
  pct?: number;
  level?: number;
};

const ACTOR = { id: "user-1", name: "Pat" };
const MSP_NS = "http://schemas.microsoft.com/project";

function mspXml(rows: Row[], opts: { statusDate?: string } = {}) {
  const tasks = rows
    .map(
      (r) => `    <Task>
      <UID>${r.uid}</UID><ID>${r.uid}</ID>
      <Name>${r.name}</Name>
      <OutlineLevel>${r.level ?? 2}</OutlineLevel>
      <WBS>${r.wbs}</WBS>
      <Summary>${(r.level ?? 2) === 1 ? 1 : 0}</Summary>
      <Start>${r.start}T08:00:00</Start>
      <Finish>${r.finish}T17:00:00</Finish>
      <PercentComplete>${r.pct ?? 0}</PercentComplete>
    </Task>`
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="${MSP_NS}">
  <Name>Update test</Name>
  <Title>Update test</Title>
  <CalendarUID>1</CalendarUID>
  <MinutesPerDay>480</MinutesPerDay>
${opts.statusDate ? `  <StatusDate>${opts.statusDate}T17:00:00</StatusDate>\n` : ""}  <Calendars>
    <Calendar>
      <UID>1</UID>
      <Name>Standard</Name>
      <IsBaseCalendar>1</IsBaseCalendar>
    </Calendar>
  </Calendars>
  <Tasks>
${tasks}
  </Tasks>
</Project>`;
}

const CIVIL: Row = { uid: 1, wbs: "1", name: "Civil", start: "2026-02-02", finish: "2026-02-27", level: 1 };
const MOBILISE: Row = { uid: 2, wbs: "1.1", name: "Mobilise", start: "2026-02-02", finish: "2026-02-06", pct: 100 };
const POUR: Row = { uid: 3, wbs: "1.2", name: "Pour slab", start: "2026-02-09", finish: "2026-02-13" };
const V1 = [CIVIL, MOBILISE, POUR];
/** Project inserts "Fix rebar" before Pour slab: Pour slab's WBS becomes 1.3. */
const V2 = [
  CIVIL,
  MOBILISE,
  { uid: 10, wbs: "1.2", name: "Fix rebar", start: "2026-02-09", finish: "2026-02-10" },
  { ...POUR, wbs: "1.3", start: "2026-02-11", finish: "2026-02-17" },
];

let n = 0;
function project() {
  n += 1;
  return createProjectFromWizard({
    org_id: "org-1",
    name: `Update ${n}`,
    creator: ACTOR,
  }).project;
}

function load(projectId: string, rows: Row[], opts: { statusDate?: string } = {}) {
  return applyCanonical({
    org_id: "org-1",
    project_id: projectId,
    filename: "v1.xml",
    actor: ACTOR,
    parsed: parseMspProject(mspXml(rows, opts)),
  });
}

const byTitle = (projectId: string, title: string) =>
  listTasks(projectId).filter((t) => t.title === title);

describe("pairing a new version with the loaded schedule", () => {
  it("an inserted task in Project does not take over the next task (diff, full match, selected)", () => {
    for (const how of ["diff", "full", "selected"] as const) {
      const p = project();
      load(p.id, V1);
      const pour = byTitle(p.id, "Pour slab")[0]!;
      addComment({ task_id: pour.id, author_id: ACTOR.id, author_name: ACTOR.name, body: "Rebar checked" });
      const parsed = parseMspProject(mspXml(V2));

      const diff = diffScheduleImport({ projectId: p.id, parsed });
      const pourChange = diff.changes.find((c) => c.liveTaskId === pour.id)!;
      expect(pourChange.kind).toBe("modified");
      expect(pourChange.matchKey).toBe("import_uid");
      expect(pourChange.name).toBe("Pour slab");
      expect(pourChange.fields.map((f) => f.field)).not.toContain("name");
      expect(pourChange.fields.find((f) => f.field === "wbs")).toMatchObject({ before: "1.2", after: "1.3" });
      expect(diff.changes.find((c) => c.name === "Fix rebar")?.kind).toBe("added");
      expect(diff.summary.matchedById).toBe(4 - 1);
      expect(diff.summary.matchedByWbs).toBe(0);
      expect(diff.idsKnown).toBe(true);
      if (how === "diff") continue;

      if (how === "full") {
        applyCanonical({
          org_id: "org-1",
          project_id: p.id,
          filename: "v2.xml",
          actor: ACTOR,
          parsed,
          mode: "match",
        });
      } else {
        applyScheduleDiffSelection({
          org_id: "org-1",
          project_id: p.id,
          filename: "v2.xml",
          actor: ACTOR,
          parsed,
          selection: { mode: "accept_selected", changeIds: defaultAcceptedIds(diff) },
        });
      }
      const after = listTasks(p.id);
      expect(after).toHaveLength(4);
      const kept = after.find((t) => t.id === pour.id)!;
      expect(kept.title).toBe("Pour slab");
      expect(kept.wbs_code).toBe("1.3");
      expect(kept.start_date).toBe("2026-02-11");
      expect(byTitle(p.id, "Pour slab")).toHaveLength(1);
      const rebar = byTitle(p.id, "Fix rebar");
      expect(rebar).toHaveLength(1);
      expect(rebar[0]!.id).not.toBe(pour.id);
      expect(rebar[0]!.import_uid).toBe("10");
    }
  });

  it("a task whose ID left the file is not paired with a newcomer that took its WBS", () => {
    const p = project();
    load(p.id, V1);
    const pour = byTitle(p.id, "Pour slab")[0]!;
    // Pour slab deleted in Project; a new task now sits at 1.2.
    const parsed = parseMspProject(
      mspXml([CIVIL, MOBILISE, { uid: 11, wbs: "1.2", name: "Cure", start: "2026-02-09", finish: "2026-02-12" }])
    );
    const diff = diffScheduleImport({ projectId: p.id, parsed });
    expect(diff.changes.find((c) => c.name === "Cure")?.kind).toBe("added");
    const gone = diff.changes.find((c) => c.liveTaskId === pour.id)!;
    expect(gone.kind).toBe("removed");
    // It came from a file, so its removal is offered as before.
    expect(gone.appCreated).toBeUndefined();
    expect(defaultAcceptedIds(diff)).toContain(gone.id);
  });

  it("a first match onto tasks built in the app pairs them by WBS", () => {
    const p = project();
    createTask({ org_id: "org-1", project_id: p.id, title: "Civil works", wbs_code: "1" });
    const mob = createTask({ org_id: "org-1", project_id: p.id, title: "Mobilise site", wbs_code: "1.1" });
    const diff = diffScheduleImport({ projectId: p.id, parsed: parseMspProject(mspXml(V1)) });
    const hit = diff.changes.find((c) => c.liveTaskId === mob.id)!;
    expect(hit.kind).toBe("modified");
    expect(hit.matchKey).toBe("wbs");
    // Paired by WBS and renamed: shown, but not ticked.
    expect(hit.checkSame).toBe(true);
    expect(defaultAcceptedIds(diff)).not.toContain(hit.id);
    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "first.xml",
      actor: ACTOR,
      parsed: parseMspProject(mspXml(V1)),
      mode: "match",
    });
    expect(listTasks(p.id).find((t) => t.id === mob.id)?.import_uid).toBe("2");
  });

  it("a file whose task IDs are all new pairs by WBS, and says so", () => {
    const p = project();
    load(p.id, V1);
    const renumbered = V1.map((r) => ({ ...r, uid: r.uid + 100 }));
    const diff = diffScheduleImport({ projectId: p.id, parsed: parseMspProject(mspXml(renumbered)) });
    expect(diff.idsKnown).toBe(false);
    expect(diff.summary.added).toBe(0);
    expect(diff.summary.matchedByWbs).toBe(3);
  });

  it("a CSV without IDs pairs by WBS first; an ID from another tool is not the same task", () => {
    const csv = parseCsvSchedule("Name,WBS,Start,Finish\nDig,1.1,2026-03-02,2026-03-04\n");
    expect(csv.rowUids).toBe(true);
    const live = [
      { id: "a", wbs_code: "1.1", import_uid: "7", source_type: "msp_xml" },
      { id: "b", wbs_code: "1.2", import_uid: "1", source_type: "msp_xml" },
    ] as unknown as Task[];
    const fromCsv = createTaskMatcher(live, { format: "csv", rowUids: true });
    expect(fromCsv.match({ uid: 1, wbs: "1.1" }, new Set())).toMatchObject({ task: { id: "a" }, key: "wbs" });
    // P6's activity 7 is not Project's Unique ID 7.
    const mixed = [...live, { id: "c", wbs_code: "2", import_uid: "5", source_type: "p6_xer" }] as unknown as Task[];
    const fromP6 = createTaskMatcher(mixed, { format: "p6_xer", fileUids: [5, 7] });
    expect(fromP6.idsKnown).toBe(true);
    expect(fromP6.match({ uid: 7, wbs: "9.9" }, new Set())).toBeNull();
    expect(fromP6.match({ uid: 5, wbs: "3" }, new Set())).toMatchObject({ task: { id: "c" }, key: "import_uid" });
  });
});

describe("tasks made in the app", () => {
  it("stay unless ticked, also under Accept all", () => {
    const p = project();
    load(p.id, V1);
    const site = createTask({ org_id: "org-1", project_id: p.id, title: "Site clean-up", wbs_code: "9" });
    const parsed = parseMspProject(mspXml(V1));
    const diff = diffScheduleImport({ projectId: p.id, parsed });
    const row = diff.changes.find((c) => c.liveTaskId === site.id)!;
    expect(row.kind).toBe("removed");
    expect(row.appCreated).toBe(true);
    expect(diff.summary.appCreatedKept).toBe(1);
    expect(defaultAcceptedIds(diff)).not.toContain(row.id);

    const all = applyScheduleDiffSelection({
      org_id: "org-1",
      project_id: p.id,
      filename: "v1b.xml",
      actor: ACTOR,
      parsed,
      selection: { mode: "accept_all", confirmRemovals: true },
    });
    expect(all.removed).toBe(0);
    expect(listTasks(p.id).some((t) => t.id === site.id)).toBe(true);

    const picked = applyScheduleDiffSelection({
      org_id: "org-1",
      project_id: p.id,
      filename: "v1c.xml",
      actor: ACTOR,
      parsed,
      selection: { mode: "accept_selected", changeIds: [row.id], confirmRemovals: true },
    });
    expect(picked.removed).toBe(1);
    expect(listTasks(p.id).some((t) => t.id === site.id)).toBe(false);
  });
});

describe("who owns progress", () => {
  function withSiteProgress() {
    const p = project();
    load(p.id, V1);
    const pour = byTitle(p.id, "Pour slab")[0]!;
    updateTask(pour.id, { progress: 60, status: "in_progress", actual_start: "2026-02-10" });
    const parsed = parseMspProject(
      mspXml([CIVIL, MOBILISE, { ...POUR, pct: 20, start: "2026-02-10", finish: "2026-02-16" }])
    );
    return { p, pour, parsed };
  }

  it("app: the file's % complete is not a change, and site progress stays (full match)", () => {
    const { p, pour, parsed } = withSiteProgress();
    const fromFile = diffScheduleImport({ projectId: p.id, parsed, progressFrom: "file" });
    expect(fromFile.changes.find((c) => c.liveTaskId === pour.id)?.fields.map((f) => f.field)).toContain("progress");
    const fromApp = diffScheduleImport({ projectId: p.id, parsed, progressFrom: "app" });
    expect(fromApp.progressFrom).toBe("app");
    const c = fromApp.changes.find((x) => x.liveTaskId === pour.id)!;
    expect(c.fields.map((f) => f.field)).not.toContain("progress");
    expect(c.fields.map((f) => f.field)).toContain("dates");

    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "v2.xml",
      actor: ACTOR,
      parsed,
      mode: "match",
      update: { progressFrom: "app" },
    });
    const after = listTasks(p.id).find((t) => t.id === pour.id)!;
    expect(after.progress).toBe(60);
    expect(after.status).toBe("in_progress");
    expect(after.actual_start).toBe("2026-02-10");
    expect(after.start_date).toBe("2026-02-10");
    expect(after.end_date).toBe("2026-02-16");
    expect(getProject(p.id)?.import_progress_from).toBe("app");
    expect(lastImportBatch(p.id)?.progress_from).toBe("app");
  });

  it("app is remembered: a later selected apply without a choice keeps site progress", () => {
    const { p, pour, parsed } = withSiteProgress();
    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "v2.xml",
      actor: ACTOR,
      parsed,
      mode: "match",
      update: { progressFrom: "app" },
    });
    updateTask(pour.id, { progress: 70 });
    const v3 = parseMspProject(mspXml([CIVIL, MOBILISE, { ...POUR, pct: 90, start: "2026-02-10", finish: "2026-02-18" }]));
    const diff = diffScheduleImport({ projectId: p.id, parsed: v3, progressFrom: "app" });
    applyScheduleDiffSelection({
      org_id: "org-1",
      project_id: p.id,
      filename: "v3.xml",
      actor: ACTOR,
      parsed: v3,
      selection: { mode: "accept_selected", changeIds: defaultAcceptedIds(diff) },
    });
    const after = listTasks(p.id).find((t) => t.id === pour.id)!;
    expect(after.progress).toBe(70);
    expect(after.end_date).toBe("2026-02-18");
  });

  it("file (the default before a choice): the file's progress is taken", () => {
    const { p, pour, parsed } = withSiteProgress();
    applyCanonical({ org_id: "org-1", project_id: p.id, filename: "v2.xml", actor: ACTOR, parsed, mode: "match" });
    expect(listTasks(p.id).find((t) => t.id === pour.id)?.progress).toBe(20);
    expect(getProject(p.id)?.import_progress_from ?? null).toBeNull();
  });
});

describe("update number and data date", () => {
  it("numbers each update, keeps its data date, and moves the status date until undone", () => {
    const p = project();
    load(p.id, V1, { statusDate: "2026-02-06" });
    const first = lastImportBatch(p.id)!;
    expect(first.update_no).toBe(1);
    expect(first.data_date).toBe("2026-02-06");
    // Appending the first programme leaves the project's status date alone.
    expect(getProject(p.id)?.status_date ?? null).toBeNull();

    const parsed = parseMspProject(mspXml(V2, { statusDate: "2026-02-27" }));
    expect(parsed.statusDate).toBe("2026-02-27");
    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "v2.xml",
      actor: ACTOR,
      parsed,
      mode: "match",
      update: { progressFrom: "file" },
    });
    const second = lastImportBatch(p.id)!;
    expect(second.update_no).toBe(2);
    expect(second.data_date).toBe("2026-02-27");
    expect(second.status_date_set).toBe(true);
    expect(getProject(p.id)?.status_date).toBe("2026-02-27");

    undoLastImport(p.id);
    expect(getProject(p.id)?.status_date ?? null).toBeNull();
    // The undone update no longer counts.
    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "v2b.xml",
      actor: ACTOR,
      parsed,
      mode: "match",
      update: { progressFrom: "app", dataDate: "2026-02-28", updateNo: 7 },
    });
    const third = lastImportBatch(p.id)!;
    expect(third.update_no).toBe(7);
    expect(third.data_date).toBe("2026-02-28");
    // Progress kept here: the status date is the site's, not the file's.
    expect(third.status_date_set).toBe(false);
    expect(getProject(p.id)?.status_date ?? null).toBeNull();
  });

  it("reads the data date from P6 XER and P6 XML", () => {
    const xer = sampleP6Xer("DD")
      .replace("day_hr_cnt\n", "day_hr_cnt\tlast_recalc_date\n")
      .replace("DD Programme\t1\t8\n", "DD Programme\t1\t8\t2026-03-31 00:00\n");
    expect(parseP6Xer(xer).statusDate).toBe("2026-03-31");
    expect(parseP6Xer(sampleP6Xer("DD")).statusDate).toBeUndefined();
    const p6xml = `<?xml version="1.0"?><APIBusinessObjects><Project><Name>P</Name><DataDate>2026-04-30T08:00:00</DataDate></Project></APIBusinessObjects>`;
    expect(parseP6Xml(p6xml).statusDate).toBe("2026-04-30");
  });
});
