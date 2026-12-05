/**
 * Recurring tasks (release E) through the two file formats: Microsoft
 * Project XML (export → import → undo) and .pmtu backups (pack → restore).
 */
import { describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "@/lib/permissions";
import {
  generateOccurrences,
  occurrenceTitle,
  patternText,
  type RecurrencePattern,
} from "@/lib/schedule/recurrence";
import { createProjectFromWizard } from "@/modules/projects/store";
import { applyCanonical, undoLastImport } from "@/modules/schedule/import/apply";
import {
  exportMspXml,
  parseMspProject,
  tasksToExportShape,
} from "@/modules/schedule/import/msp-xml";
import { addResource } from "@/modules/schedule/import/store";
import { packPmtuSchedule } from "@/modules/schedule/pmtu/pack";
import { restorePmtuPackage } from "@/modules/schedule/pmtu/restore";
import {
  createRecurrence,
  getRecurrence,
  listProjectRecurrences,
  recurrencePattern,
} from "@/modules/schedule/recurrence-store";
import { createTask, listTasks, updateTask, type Task } from "@/modules/tasks/store";

const ACTOR = { id: "user-1", name: "Pat" };

function project(name: string) {
  return createProjectFromWizard({ org_id: DEMO_ORG_ID, name, creator: ACTOR }).project;
}

/** Thursdays from 28 May 2026: Corpus Christi (Thu 4 Jun) moves to Fri 5 Jun. */
const WEEKLY: RecurrencePattern = {
  frequency: "weekly",
  interval: 1,
  weekdays: [4],
  start: "2026-05-28",
  end: { kind: "count", count: 6 },
  durationDays: 1,
  nonWorking: "next",
};

/** A series as the "New recurring task" action makes it (built-in T&T calendar). */
function makeSeries(projectId: string, title: string, pattern: RecurrencePattern, resourceIds: string[] = []) {
  const occ = generateOccurrences(pattern, null).occurrences;
  const summary = createTask({
    org_id: DEMO_ORG_ID,
    project_id: projectId,
    title,
    description: patternText(pattern),
    start_date: occ[0]!.start,
    end_date: occ[occ.length - 1]!.finish,
  });
  const rec = createRecurrence({
    org_id: DEMO_ORG_ID,
    project_id: projectId,
    summary_task_id: summary.id,
    pattern,
    resource_ids: resourceIds,
    actor: ACTOR,
  });
  updateTask(summary.id, { recurrence_id: rec.id });
  for (const o of occ) {
    createTask({
      org_id: DEMO_ORG_ID,
      project_id: projectId,
      title: occurrenceTitle(title, o.index),
      parent_id: summary.id,
      start_date: o.start,
      end_date: o.finish,
      recurrence_id: rec.id,
      occurrence_index: o.index,
    });
  }
  return { summary, rec, occ };
}

function series(tasks: Task[], title: string) {
  const summary = tasks.find((t) => t.title === title)!;
  const occurrences = tasks
    .filter((t) => t.parent_id === summary.id)
    .sort((a, b) => (a.occurrence_index ?? 0) - (b.occurrence_index ?? 0));
  return { summary, occurrences };
}

describe("recurring tasks in Microsoft Project XML", () => {
  it("exports the summary as <Recurring>, imports it back as a series, and undo removes it", () => {
    const src = project("Recurring export");
    const { occ } = makeSeries(src.id, "Site meeting", WEEKLY);
    createTask({ org_id: DEMO_ORG_ID, project_id: src.id, title: "Pour slab", start_date: "2026-06-01", end_date: "2026-06-05" });

    const tasks = listTasks(src.id);
    const idToUid = new Map(tasks.map((t, i) => [t.id, i + 1]));
    const xml = exportMspXml({
      projectName: "Recurring export",
      tasks: tasksToExportShape(tasks, idToUid),
      calendars: [],
      resources: [],
      assignments: [],
    });
    // Only the summary carries the flag; occurrences are its subtasks.
    expect(xml.match(/<Recurring>1<\/Recurring>/g)).toHaveLength(1);
    expect(xml).not.toContain("<RecurringData>");

    const parsed = parseMspProject(xml);
    expect(parsed.tasks.find((t) => t.name === "Site meeting")?.recurring).toBe(true);
    expect(parsed.unsupported.some((u) => /recurring/i.test(u.field))).toBe(false);

    const dst = project("Recurring import");
    applyCanonical({ org_id: DEMO_ORG_ID, project_id: dst.id, filename: "rec.xml", actor: ACTOR, parsed });
    const { summary, occurrences } = series(listTasks(dst.id), "Site meeting");
    expect(summary.recurrence_id).toBeTruthy();
    expect(summary.occurrence_index ?? null).toBeNull();
    // The file's dates are kept, numbered in date order.
    expect(occurrences.map((t) => [t.occurrence_index, t.start_date])).toEqual(occ.map((o) => [o.index, o.start]));
    expect(occurrences.every((t) => t.recurrence_id === summary.recurrence_id)).toBe(true);
    // The pattern is read back from the dates, holiday move and all.
    const rec = getRecurrence(summary.recurrence_id!)!;
    expect(rec.summary_task_id).toBe(summary.id);
    expect(recurrencePattern(rec)).toMatchObject({
      frequency: "weekly",
      interval: 1,
      weekdays: [4],
      start: "2026-05-28",
      end: { kind: "count", count: 6 },
      nonWorking: "next",
    });
    // The plain task stays plain.
    expect(listTasks(dst.id).find((t) => t.title === "Pour slab")?.recurrence_id ?? null).toBeNull();

    undoLastImport(dst.id);
    expect(listProjectRecurrences(dst.id)).toHaveLength(0);
  });

  it("reads a <RecurringData> pattern when a file has one", () => {
    const xml = `<Project xmlns="http://schemas.microsoft.com/project">
  <Name>Walks</Name>
  <Tasks>
    <Task><UID>1</UID><ID>1</ID><Name>Safety walk</Name><OutlineLevel>1</OutlineLevel><Summary>1</Summary>
      <Start>2026-07-07T08:00:00</Start><Finish>2026-09-08T17:00:00</Finish><Recurring>1</Recurring>
      <RecurringData><Type>5</Type><Period>1</Period><MonthItem>4</MonthItem><MonthPosition>0</MonthPosition>
        <Occurrences>3</Occurrences><FromDate>2026-07-01T08:00:00</FromDate></RecurringData>
    </Task>
    <Task><UID>2</UID><ID>2</ID><Name>Safety walk 1</Name><OutlineLevel>2</OutlineLevel><Start>2026-07-07T08:00:00</Start><Finish>2026-07-07T17:00:00</Finish></Task>
    <Task><UID>3</UID><ID>3</ID><Name>Safety walk 2</Name><OutlineLevel>2</OutlineLevel><Start>2026-08-04T08:00:00</Start><Finish>2026-08-04T17:00:00</Finish></Task>
    <Task><UID>4</UID><ID>4</ID><Name>Safety walk 3</Name><OutlineLevel>2</OutlineLevel><Start>2026-09-01T08:00:00</Start><Finish>2026-09-01T17:00:00</Finish></Task>
  </Tasks>
</Project>`;
    const parsed = parseMspProject(xml);
    const head = parsed.tasks[0]!;
    // RecurringData's own <Type> must not read as the task type.
    expect(head.effortType ?? null).toBeNull();
    expect(head.recurringData).toMatchObject({ type: 5, monthItem: 4, monthPosition: 0, occurrences: 3 });
    expect(parsed.unsupported.some((u) => /Recurring/i.test(u.field))).toBe(false);

    const dst = project("Walks");
    applyCanonical({ org_id: DEMO_ORG_ID, project_id: dst.id, filename: "walks.xml", actor: ACTOR, parsed });
    const { summary, occurrences } = series(listTasks(dst.id), "Safety walk");
    expect(occurrences.map((t) => t.occurrence_index)).toEqual([1, 2, 3]);
    expect(recurrencePattern(getRecurrence(summary.recurrence_id!)!)).toMatchObject({
      frequency: "monthly",
      monthly: { mode: "nth", nth: 1, weekday: 2 },
      start: "2026-07-01",
      end: { kind: "count", count: 3 },
    });
  });

  it("treats occurrence rows that Project also flags as recurring as plain occurrences", () => {
    const row = (uid: number, level: number, name: string, start: string, extra = "") =>
      `<Task><UID>${uid}</UID><ID>${uid}</ID><Name>${name}</Name><OutlineLevel>${level}</OutlineLevel><Start>${start}T08:00:00</Start><Finish>${start}T17:00:00</Finish>${extra}</Task>`;
    const xml = `<Project xmlns="http://schemas.microsoft.com/project"><Tasks>
    ${row(1, 1, "Recurring Task", "2003-02-03", "<Summary>1</Summary><Recurring>1</Recurring>")}
    ${row(2, 2, "Recurring Task 1", "2003-02-03", "<Recurring>1</Recurring>")}
    ${row(3, 2, "Recurring Task 2", "2003-03-03", "<Recurring>1</Recurring>")}
  </Tasks></Project>`;
    const parsed = parseMspProject(xml);
    expect(parsed.tasks.map((t) => Boolean(t.recurring))).toEqual([true, false, false]);
    expect(parsed.unsupported.some((u) => /recurring/i.test(u.field))).toBe(false);
    const dst = project("MPX recurring");
    applyCanonical({ org_id: DEMO_ORG_ID, project_id: dst.id, filename: "sample.xml", actor: ACTOR, parsed });
    const { summary, occurrences } = series(listTasks(dst.id), "Recurring Task");
    expect(occurrences.map((t) => t.occurrence_index)).toEqual([1, 2]);
    // Two Mondays four weeks apart (3 Feb, 3 Mar) read as monthly, not "every 4 weeks".
    const pattern = recurrencePattern(getRecurrence(summary.recurrence_id!)!);
    expect(pattern.frequency).toBe("monthly");
    expect(generateOccurrences(pattern, null).occurrences.map((o) => o.start)).toEqual(["2003-02-03", "2003-03-03"]);
  });

  it("imports a recurring task with no occurrences as one task, and says so", () => {
    const xml = `<Project xmlns="http://schemas.microsoft.com/project">
  <Tasks>
    <Task><UID>1</UID><ID>1</ID><Name>Toolbox talk</Name><OutlineLevel>1</OutlineLevel><Recurring>1</Recurring>
      <Start>2026-07-06T08:00:00</Start><Finish>2026-07-06T17:00:00</Finish></Task>
  </Tasks>
</Project>`;
    const parsed = parseMspProject(xml);
    expect(parsed.tasks[0]!.recurring).toBe(false);
    expect(parsed.unsupported.map((u) => u.field)).toContain(
      "Recurring tasks without occurrences (imported as one task)"
    );
  });

  it("warns, and keeps a plain summary, when the dates follow no pattern", () => {
    const row = (uid: number, start: string) =>
      `<Task><UID>${uid}</UID><ID>${uid}</ID><Name>Visit ${uid}</Name><OutlineLevel>2</OutlineLevel><Start>${start}T08:00:00</Start><Finish>${start}T17:00:00</Finish></Task>`;
    const xml = `<Project xmlns="http://schemas.microsoft.com/project"><Tasks>
    <Task><UID>1</UID><ID>1</ID><Name>Client visits</Name><OutlineLevel>1</OutlineLevel><Summary>1</Summary><Recurring>1</Recurring></Task>
    ${row(2, "2026-06-01")}${row(3, "2026-06-03")}${row(4, "2026-06-17")}${row(5, "2026-07-30")}${row(6, "2026-09-02")}
  </Tasks></Project>`;
    const dst = project("Visits");
    const res = applyCanonical({
      org_id: DEMO_ORG_ID,
      project_id: dst.id,
      filename: "visits.xml",
      actor: ACTOR,
      parsed: parseMspProject(xml),
    });
    expect(res.warnings.join(" ")).toContain("“Client visits” is a recurring task in the file, but its dates do not follow");
    expect(listProjectRecurrences(dst.id)).toHaveLength(0);
    expect(listTasks(dst.id).filter((t) => t.recurrence_id)).toHaveLength(0);
  });
});

describe("recurring tasks in .pmtu backups", () => {
  it("restores the series, its pattern, default resources and occurrence numbers", () => {
    const src = project("Recurring backup");
    const res = addResource({
      id: crypto.randomUUID(),
      project_id: src.id,
      msp_uid: null,
      name: "Site engineer",
      type: "work",
      user_id: null,
      calendar_id: null,
      max_units: 1,
      standard_rate: null,
    });
    const pattern: RecurrencePattern = {
      ...WEEKLY,
      weekdays: [1, 4],
      interval: 2,
      end: { kind: "until", date: "2026-08-31" },
      nonWorking: "skip",
      durationDays: 2,
    };
    const { occ } = makeSeries(src.id, "Progress review", pattern, [res.id]);

    const restored = restorePmtuPackage({
      archive: packPmtuSchedule(src).bytes,
      org_id: DEMO_ORG_ID,
      actor: { id: "restorer", name: "Rita" },
      mode: "create",
    });
    const pid = restored.project.id;
    const { summary, occurrences } = series(listTasks(pid), "Progress review");
    expect(summary.recurrence_id).toBeTruthy();
    const rec = getRecurrence(summary.recurrence_id!)!;
    expect(rec.project_id).toBe(pid);
    expect(rec.summary_task_id).toBe(summary.id);
    expect(recurrencePattern(rec)).toEqual(pattern);
    // Default resources point at the restored resource, not the original.
    expect(rec.resource_ids).toHaveLength(1);
    expect(rec.resource_ids[0]).not.toBe(res.id);
    expect(occurrences.map((t) => [t.occurrence_index, t.start_date, t.recurrence_id])).toEqual(
      occ.map((o) => [o.index, o.start, rec.id])
    );
  });

  it("restores packages from before recurring tasks as plain tasks", () => {
    const src = project("Old backup");
    createTask({ org_id: DEMO_ORG_ID, project_id: src.id, title: "Dig", start_date: "2026-06-01", end_date: "2026-06-03" });
    const restored = restorePmtuPackage({
      archive: packPmtuSchedule(src).bytes,
      org_id: DEMO_ORG_ID,
      actor: { id: "restorer", name: "Rita" },
      mode: "create",
    });
    expect(listProjectRecurrences(restored.project.id)).toHaveLength(0);
    expect(listTasks(restored.project.id)[0]!.recurrence_id ?? null).toBeNull();
  });
});
