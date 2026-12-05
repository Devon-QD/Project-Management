/**
 * Round trip: import a sample → export it as MS Project XML (the same
 * exporter the Schedule page uses) → import that XML again. Anything the
 * export loses or shifts (dates, links, lags, outline, milestones, progress)
 * shows up as a diff here. One sample also goes on through MPXJ to Primavera
 * XER and back.
 */
import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { convertMspdiToFormat } from "@/modules/schedule/import/mpp-sidecar";
import { exportMspXml, parseMspProject } from "@/modules/schedule/import/msp-xml";
import { parseSchedule } from "@/modules/schedule/import/parse";
import { parseP6Xer } from "@/modules/schedule/import/p6-xer";
import type { CanonicalSchedule } from "@/modules/schedule/import/types";

const ROOT = path.join(process.cwd(), "fixtures/schedule");

function load(rel: string) {
  const res = parseSchedule(path.basename(rel), new Uint8Array(fs.readFileSync(path.join(ROOT, rel))));
  if (!res.ok) throw new Error(`${rel}: ${res.error}`);
  return res.parsed;
}

/** Canonical schedule → the exporter's input (as tasksToExportShape builds it). */
function toExport(parsed: CanonicalSchedule): Parameters<typeof exportMspXml>[0] {
  return {
    projectName: parsed.name || "Round trip",
    minutesPerDay: parsed.minutesPerDay,
    calendars: parsed.calendars,
    resources: parsed.resources.map((r) => ({ uid: r.uid, name: r.name, type: r.type })),
    assignments: parsed.assignments,
    tasks: parsed.tasks.map((t) => ({
      id: String(t.uid),
      uid: t.uid,
      title: t.name,
      description: t.notes,
      start_date: t.start,
      end_date: t.finish,
      progress: t.percent,
      priority: t.priority,
      parent_id: null,
      wbs: t.wbs,
      outlineLevel: t.outlineLevel,
      milestone: t.milestone,
      summary: t.summary,
      calendarUid: t.calendarUid ?? undefined,
      dependencies: t.predecessors.map((p) => ({ predUid: p.uid, type: p.type, lag_days: p.lagDays })),
      baseline_start: t.baselineStart,
      baseline_due: t.baselineFinish,
      constraint_date: t.constraintDate,
      cost_amount: t.cost,
      actual_start: t.actualStart ?? null,
      actual_finish: t.actualFinish ?? null,
      effort_type: t.effortType ?? null,
      effort_driven: t.effortDriven ?? null,
      work_hours: t.workHours ?? null,
    })),
  };
}

/** Task types, effort-driven and work, by task name (resource-loaded scheduling). */
function effort(parsed: CanonicalSchedule) {
  const nameOf = new Map(parsed.tasks.map((t) => [t.uid, t.name]));
  return {
    tasks: parsed.tasks.map((t) => ({
      name: t.name,
      type: t.effortType ?? "fixed_duration",
      effortDriven: Boolean(t.effortDriven) || t.effortType === "fixed_work",
      work: t.workHours ?? null,
    })),
    assignments: parsed.assignments.map((a) => ({
      task: nameOf.get(a.taskUid),
      units: a.units,
      work: a.workHours ?? null,
    })),
  };
}

/** What a user sees on the Gantt for each task. */
function view(parsed: CanonicalSchedule) {
  const nameOf = new Map(parsed.tasks.map((t) => [t.uid, t.name]));
  return parsed.tasks.map((t) => ({
    name: t.name,
    outline: t.outlineLevel,
    start: t.start,
    finish: t.finish,
    milestone: t.milestone,
    percent: t.percent,
    preds: t.predecessors
      .map((p) => `${nameOf.get(p.uid)} ${p.type}${p.lagDays ? (p.lagDays > 0 ? "+" : "") + p.lagDays : ""}`)
      .sort(),
  }));
}

const SAMPLES = [
  "mpxj/task-links-project2019-mspdi.xml",
  "mpxj/task-links-project2007-mpp12.mpp",
  "mpxj/project1.planner",
  "mpxj/HouseBuildingSample.gan",
  "mpxj/percent-complete-8.4.xer",
  "csv/tt-programme.csv",
  "csv/us-msproject-export.csv",
  "csv/programme-two-sheets.xlsx",
];

describe("export → re-import keeps what the Gantt shows", () => {
  for (const rel of SAMPLES) {
    it(rel, () => {
      const first = load(rel);
      const xml = exportMspXml(toExport(first));
      const again = parseSchedule("roundtrip.xml", new TextEncoder().encode(xml));
      if (!again.ok) throw new Error(again.error);
      expect(view(again.parsed)).toEqual(view(first));
    });
  }

  it("keeps task types, effort-driven and work hours (MS Project XML sample)", () => {
    const first = load("mpxj/task-links-project2019-mspdi.xml");
    expect(first.tasks.every((t) => t.effortType === "fixed_units")).toBe(true);
    expect(first.assignments.some((a) => a.workHours === 8)).toBe(true);
    const again = parseMspProject(exportMspXml(toExport(first)));
    expect(effort(again)).toEqual(effort(first));
  });

  it("keeps all three task types, effort-driven and part hours", () => {
    const base = load("mpxj/task-links-project2019-mspdi.xml");
    const input = toExport(base);
    const [a, b, c] = input.tasks;
    Object.assign(a!, { effort_type: "fixed_duration", effort_driven: false, work_hours: 12.5 });
    Object.assign(b!, { effort_type: "fixed_units", effort_driven: true, work_hours: 40 });
    Object.assign(c!, { effort_type: "fixed_work", effort_driven: false, work_hours: 26.67 });
    input.assignments = [
      { taskUid: a!.uid, resourceUid: input.resources[0]!.uid, units: 1.5, workHours: 12.5 },
      { taskUid: b!.uid, resourceUid: input.resources[0]!.uid, units: 0.5, workHours: null },
    ];
    const xml = exportMspXml(input);
    expect(xml).toContain("<Work>PT12H30M0S</Work>");
    const again = parseMspProject(xml);
    const byUid = new Map(again.tasks.map((t) => [t.uid, t]));
    expect(byUid.get(a!.uid)).toMatchObject({ effortType: "fixed_duration", effortDriven: false, workHours: 12.5 });
    expect(byUid.get(b!.uid)).toMatchObject({ effortType: "fixed_units", effortDriven: true, workHours: 40 });
    // Fixed work is always effort-driven in Microsoft Project.
    expect(byUid.get(c!.uid)).toMatchObject({ effortType: "fixed_work", effortDriven: true, workHours: 26.67 });
    expect(again.assignments.map((x) => [x.units, x.workHours ?? null])).toEqual([
      [1.5, 12.5],
      [0.5, null],
    ]);
    // A task with no work hours writes no <Work> and reads back as none.
    expect(again.tasks.find((t) => t.uid === input.tasks[3]!.uid)?.workHours ?? null).toBeNull();
  });

  it("MS Project XML → Primavera XER (MPXJ) → back keeps tasks and links", () => {
    const first = load("mpxj/task-links-project2019-mspdi.xml");
    const xer = convertMspdiToFormat(exportMspXml(toExport(first)), "xer");
    if (!xer.ok) throw new Error(xer.error);
    const back = parseP6Xer(new TextDecoder("latin1").decode(xer.bytes));
    const pick = (p: CanonicalSchedule) =>
      view(p).map(({ name, start, finish, preds }) => ({ name, start, finish, preds }));
    expect(pick(back)).toEqual(pick(first));
  });
});
