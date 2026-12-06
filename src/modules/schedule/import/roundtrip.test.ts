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
import {
  exportMspXml as writeMspXml,
  parseMspProject,
  shareMspOvertime,
} from "@/modules/schedule/import/msp-xml";
import { loadMspdiSchema, validateMspdi } from "@/modules/schedule/import/mspdi-schema";
import { checkForProject } from "@/modules/schedule/import/project-check";
import { parseSchedule } from "@/modules/schedule/import/parse";
import { parseP6Xer } from "@/modules/schedule/import/p6-xer";
import type { CanonicalSchedule } from "@/modules/schedule/import/types";

const ROOT = path.join(process.cwd(), "fixtures/schedule");

/** Microsoft's MSPDI schema as MPXJ compiled it (vendor/mpxj-convert.jar). */
const MSPDI = loadMspdiSchema(path.join(process.cwd(), "vendor/mpxj-convert.jar"));

/**
 * Every export in this file is checked against the MSPDI schema's element
 * names and order first, so an element written out of sequence fails here
 * (Microsoft Project rejects or misreads such files).
 */
function exportMspXml(input: Parameters<typeof writeMspXml>[0]): string {
  const xml = writeMspXml(input);
  expect(validateMspdi(xml, MSPDI)).toEqual([]);
  // And Project's own rules (1.34): outline, links, calendars, date range.
  expect(checkForProject(xml).problems.filter((p) => p.level === "error")).toEqual([]);
  return xml;
}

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
    projectCalendarUid: parsed.projectCalendarUid ?? undefined,
    resources: parsed.resources.map((r) => ({
      uid: r.uid,
      name: r.name,
      type: r.type,
      standardRate: r.standardRate,
      overtimeRate: r.overtimeRate ?? null,
      costPerUse: r.costPerUse ?? null,
      rates: r.rates,
    })),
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
      deadline: t.deadline ?? null,
      cost_amount: t.cost,
      actual_start: t.actualStart ?? null,
      actual_finish: t.actualFinish ?? null,
      effort_type: t.effortType ?? null,
      effort_driven: t.effortDriven ?? null,
      work_hours: t.workHours ?? null,
      overtime_hours: t.overtimeHours ?? null,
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

/**
 * Exports kept for opening in Project desktop (docs/project-desktop-check.md):
 * each file must be what the exporter writes today. After an export change,
 * write them again with UPDATE_PROJECT_CHECK=1.
 */
const PROJECT_CHECK_FILES: Record<string, () => Parameters<typeof exportMspXml>[0]> = {
  "tt-programme.xml": () => toExport(load("csv/tt-programme.csv")),
  "house-building.xml": () => toExport(load("mpxj/HouseBuildingSample.gan")),
  "task-links-2019.xml": () => toExport(load("mpxj/task-links-project2019-mspdi.xml")),
  // The programme with 5-, 6- and 7-day crews: Project must schedule each
  // task on its own calendar (they used to arrive as resource calendars).
  "mixed-calendars.xml": () => {
    const input = toExport(load("csv/tt-programme.csv"));
    const week = (days: number) => [days === 7, true, true, true, true, true, days >= 6];
    input.calendars = [
      { uid: 1, name: "5-day", isBase: true, hoursPerDay: 8, weekdays: week(5), exceptions: [{ date: "2026-04-03", name: "Good Friday", working: false }] },
      { uid: 2, name: "6-day crew", isBase: false, hoursPerDay: 8, weekdays: week(6), exceptions: [] },
      { uid: 3, name: "7-day pours", isBase: false, hoursPerDay: 8, weekdays: week(7), exceptions: [] },
    ];
    input.projectCalendarUid = 1;
    for (const t of input.tasks) {
      if (/^Pour /.test(t.title)) t.calendarUid = 3;
      else if (/reinforcement|Columns|Slab/.test(t.title)) t.calendarUid = 2;
    }
    return input;
  },
};

describe("Project desktop check files", () => {
  const out = path.join(ROOT, "project-check");
  for (const [name, build] of Object.entries(PROJECT_CHECK_FILES)) {
    it(`${name} is today's export`, () => {
      const xml = exportMspXml(build());
      const file = path.join(out, name);
      if (process.env.UPDATE_PROJECT_CHECK === "1") {
        fs.mkdirSync(out, { recursive: true });
        fs.writeFileSync(file, xml);
      }
      expect(fs.readFileSync(file, "utf8")).toBe(xml);
    });
  }
});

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

  it("keeps overtime both ways (<OvertimeWork> on assignments and tasks)", () => {
    const base = load("mpxj/task-links-project2019-mspdi.xml");
    const input = toExport(base);
    const [a, b] = input.tasks;
    const res = input.resources[0]!.uid;
    Object.assign(a!, { work_hours: 80, overtime_hours: 16 });
    Object.assign(b!, { work_hours: 40, overtime_hours: null });
    input.assignments = [
      { taskUid: a!.uid, resourceUid: res, units: 1, workHours: 80, overtimeHours: 16 },
      { taskUid: b!.uid, resourceUid: res, units: 1, workHours: 40 },
    ];
    const xml = exportMspXml(input);
    expect(xml.match(/<OvertimeWork>PT16H0M0S<\/OvertimeWork>/g)).toHaveLength(2);
    const again = parseMspProject(xml);
    const byUid = new Map(again.tasks.map((t) => [t.uid, t]));
    expect(byUid.get(a!.uid)?.overtimeHours).toBe(16);
    expect(byUid.get(b!.uid)?.overtimeHours ?? null).toBeNull();
    expect(again.assignments.map((x) => [x.taskUid, x.workHours, x.overtimeHours ?? null])).toEqual([
      [a!.uid, 80, 16],
      [b!.uid, 40, null],
    ]);
    // And out again the same.
    expect(exportMspXml(toExport(again))).toContain("<OvertimeWork>PT16H0M0S</OvertimeWork>");
    // Nothing planned as overtime writes no <OvertimeWork>.
    expect(exportMspXml(toExport(base))).not.toContain("<OvertimeWork>");
  });

  it("shares a task's <OvertimeWork> over its assignments when they carry none", () => {
    const base = load("mpxj/task-links-project2019-mspdi.xml");
    const input = toExport(base);
    const [a] = input.tasks;
    const res = input.resources[0]!.uid;
    input.resources.push({ uid: 9001, name: "Second crew", type: "work", standardRate: 50 });
    Object.assign(a!, { work_hours: 80, overtime_hours: 8 });
    input.assignments = [
      { taskUid: a!.uid, resourceUid: res, units: 1, workHours: 60 },
      { taskUid: a!.uid, resourceUid: 9001, units: 1, workHours: 20 },
    ];
    const again = parseMspProject(exportMspXml(input));
    expect(again.assignments.map((x) => [x.resourceUid, x.overtimeHours ?? null])).toEqual([
      [res, 6],
      [9001, 2],
    ]);
  });

  it("splits hours by day into regular and overtime in the assignment's proportion", () => {
    const assignments = [
      {
        taskUid: 1,
        resourceUid: 1,
        units: 1,
        workHours: 50,
        overtimeHours: 10,
        days: [
          { date: "2027-02-01", hours: 10 },
          { date: "2027-02-02", hours: 0 },
        ],
      },
    ];
    shareMspOvertime([{ uid: 1 }], [{ uid: 1, type: "work" }], assignments);
    expect(assignments[0]!.days).toEqual([
      { date: "2027-02-01", hours: 8, overtime_hours: 2 },
      { date: "2027-02-02", hours: 0, overtime_hours: null },
    ]);
  });

  it("keeps deadlines both ways (Project XML <Deadline>)", () => {
    const base = load("mpxj/task-links-project2019-mspdi.xml");
    const input = toExport(base);
    const [a, b, c] = input.tasks;
    // One before its task's finish (missed), one after it, one on a milestone-style task.
    Object.assign(a!, { deadline: "2026-01-02" });
    Object.assign(b!, { deadline: "2027-06-30" });
    Object.assign(c!, { deadline: c!.end_date });
    const xml = exportMspXml(input);
    // Project stores a deadline as the end of that working day.
    expect(xml).toContain("<Deadline>2026-01-02T17:00:00</Deadline>");
    expect(xml).toContain("<Deadline>2027-06-30T17:00:00</Deadline>");
    // Tasks without one write no tag.
    expect(xml.match(/<Deadline>/g)).toHaveLength(3);

    const again = parseMspProject(xml);
    const byUid = new Map(again.tasks.map((t) => [t.uid, t]));
    expect(byUid.get(a!.uid)?.deadline).toBe("2026-01-02");
    expect(byUid.get(b!.uid)?.deadline).toBe("2027-06-30");
    expect(byUid.get(c!.uid)?.deadline).toBe(c!.end_date);
    expect(again.tasks.filter((t) => t.deadline).map((t) => t.uid).sort()).toEqual(
      [a!.uid, b!.uid, c!.uid].sort()
    );
    // Read into the field, so no longer listed as "will look different".
    expect(again.unsupported.some((u) => /deadline/i.test(u.field))).toBe(false);
    expect(again.mapping.some((m) => m.source === "Deadline")).toBe(true);
    // A second trip changes nothing, and the dates the Gantt shows stay put.
    const third = parseMspProject(exportMspXml(toExport(again)));
    expect(third.tasks.map((t) => [t.uid, t.deadline ?? null])).toEqual(
      again.tasks.map((t) => [t.uid, t.deadline ?? null])
    );
    expect(view(again)).toEqual(view(base));
  });

  it("keeps manual / automatic scheduling and levelling delays both ways (<Manual>, <LevelingDelay>)", () => {
    const base = load("mpxj/task-links-project2019-mspdi.xml");
    const input = toExport(base);
    const [a, b, c] = input.tasks;
    Object.assign(a!, { schedule_mode: "auto", leveling_delay: 3 });
    Object.assign(b!, { schedule_mode: "manual" });
    // No mode (every task before 1.23): manual, as it behaves in the app.
    Object.assign(c!, { schedule_mode: null });
    const xml = exportMspXml(input);
    expect(xml).toMatch(new RegExp(`<UID>${a!.uid}</UID>[\\s\\S]*?<Manual>0</Manual>`));
    expect(xml).toMatch(new RegExp(`<UID>${b!.uid}</UID>[\\s\\S]*?<Manual>1</Manual>`));
    expect(xml).toMatch(new RegExp(`<UID>${c!.uid}</UID>[\\s\\S]*?<Manual>1</Manual>`));
    // 3 working days of 480 minutes, in tenths of a minute, format 7 (days).
    expect(xml).toContain("<LevelingDelay>14400</LevelingDelay>");
    expect(xml.match(/<LevelingDelay>/g)).toHaveLength(1);

    const again = parseMspProject(xml);
    const byUid = new Map(again.tasks.map((t) => [t.uid, t]));
    expect(byUid.get(a!.uid)?.manual).toBe(false);
    expect(byUid.get(a!.uid)?.levelingDelayDays).toBe(3);
    expect(byUid.get(b!.uid)?.manual).toBe(true);
    expect(byUid.get(c!.uid)?.manual).toBe(true);
    expect(byUid.get(b!.uid)?.levelingDelayDays).toBeUndefined();
    // Read into the field: no "manually scheduled" note any more.
    expect(again.unsupported.some((u) => /manual/i.test(u.field))).toBe(false);
    expect(again.mapping.some((m) => m.source === "Manual")).toBe(true);
    // A second trip changes nothing, and the dates the Gantt shows stay put.
    const back = toExport(again).tasks.map((t, i) => ({
      ...t,
      schedule_mode: again.tasks[i]!.manual == null ? null : again.tasks[i]!.manual ? ("manual" as const) : ("auto" as const),
      leveling_delay: again.tasks[i]!.levelingDelayDays ?? null,
    }));
    const third = parseMspProject(exportMspXml({ ...toExport(again), tasks: back }));
    expect(third.tasks.map((t) => [t.uid, t.manual, t.levelingDelayDays ?? null])).toEqual(
      again.tasks.map((t) => [t.uid, t.manual, t.levelingDelayDays ?? null])
    );
    expect(view(again)).toEqual(view(base));
  });

  it("reads Project's <Manual> and an elapsed-day <LevelingDelay>", () => {
    const xml = `<Project xmlns="http://schemas.microsoft.com/project">
      <Name>Modes</Name>
      <MinutesPerDay>480</MinutesPerDay>
      <Tasks>
        <Task><UID>1</UID><ID>1</ID><Name>Auto</Name><Manual>0</Manual><OutlineLevel>1</OutlineLevel>
          <Start>2026-04-20T08:00:00</Start><Finish>2026-05-08T17:00:00</Finish>
          <LevelingDelay>100800</LevelingDelay><LevelingDelayFormat>8</LevelingDelayFormat>
        </Task>
        <Task><UID>2</UID><ID>2</ID><Name>Pinned</Name><Manual>1</Manual><OutlineLevel>1</OutlineLevel>
          <Start>2026-05-11T08:00:00</Start><Finish>2026-05-12T17:00:00</Finish>
          <LevelingDelay>0</LevelingDelay>
        </Task>
        <Task><UID>3</UID><ID>3</ID><Name>Unsaid</Name><OutlineLevel>1</OutlineLevel>
          <Start>2026-05-11T08:00:00</Start><Finish>2026-05-12T17:00:00</Finish>
        </Task>
      </Tasks>
    </Project>`;
    const parsed = parseMspProject(xml);
    // 7 elapsed days (100800 tenths of a minute) = 5 working days.
    expect(parsed.tasks.map((t) => [t.name, t.manual, t.levelingDelayDays])).toEqual([
      ["Auto", false, 5],
      ["Pinned", true, null],
      ["Unsaid", undefined, undefined],
    ]);
    expect(parsed.unsupported.filter((u) => /manual|level/i.test(u.field))).toEqual([]);
  });

  it("keeps the file's start for automatic tasks with nothing before them", () => {
    const xml = `<Project xmlns="http://schemas.microsoft.com/project">
      <Name>Held starts</Name>
      <MinutesPerDay>480</MinutesPerDay>
      <Tasks>
        <Task><UID>1</UID><ID>1</ID><Name>Mobilise</Name><Manual>0</Manual><OutlineLevel>1</OutlineLevel>
          <Start>2026-04-20T08:00:00</Start><Finish>2026-04-24T17:00:00</Finish>
        </Task>
        <Task><UID>2</UID><ID>2</ID><Name>Excavate</Name><Manual>0</Manual><OutlineLevel>1</OutlineLevel>
          <Start>2026-04-27T08:00:00</Start><Finish>2026-05-01T17:00:00</Finish>
          <PredecessorLink><PredecessorUID>1</PredecessorUID><Type>1</Type></PredecessorLink>
        </Task>
        <Task><UID>3</UID><ID>3</ID><Name>Fence</Name><Manual>0</Manual><OutlineLevel>1</OutlineLevel>
          <Start>2026-05-04T08:00:00</Start><Finish>2026-05-05T17:00:00</Finish>
          <ConstraintType>2</ConstraintType><ConstraintDate>2026-05-04T08:00:00</ConstraintDate>
        </Task>
        <Task><UID>4</UID><ID>4</ID><Name>Site office</Name><Manual>1</Manual><OutlineLevel>1</OutlineLevel>
          <Start>2026-05-11T08:00:00</Start><Finish>2026-05-12T17:00:00</Finish>
        </Task>
        <Task><UID>5</UID><ID>5</ID><Name>Survey</Name><Manual>0</Manual><OutlineLevel>1</OutlineLevel>
          <Start>2026-04-13T08:00:00</Start><Finish>2026-04-14T17:00:00</Finish>
          <ActualStart>2026-04-13T08:00:00</ActualStart>
        </Task>
      </Tasks>
    </Project>`;
    const parsed = parseMspProject(xml);
    expect(parsed.tasks.map((t) => [t.name, t.constraintType, t.constraintDate])).toEqual([
      // Automatic, nothing before it, no constraint: held as Start no earlier than.
      ["Mobilise", 4, "2026-04-20"],
      // Linked, constrained, manual or started: as the file says.
      ["Excavate", null, null],
      ["Fence", 2, "2026-05-04"],
      ["Site office", null, null],
      ["Survey", null, null],
    ]);
    expect(parsed.warnings.some((w) => /1 automatic task has nothing before it/.test(w))).toBe(true);
  });

  it("reads a Project-written <Deadline> (any time of day) into the field", () => {
    const xml = `<Project xmlns="http://schemas.microsoft.com/project">
      <Name>Deadlines</Name>
      <Tasks>
        <Task><UID>1</UID><ID>1</ID><Name>Roof</Name><OutlineLevel>1</OutlineLevel>
          <Start>2026-04-20T08:00:00</Start><Finish>2026-05-08T17:00:00</Finish>
          <Deadline>2026-05-01T17:00:00</Deadline>
          <Baseline><Number>0</Number><Start>2026-04-20T08:00:00</Start><Finish>2026-05-08T17:00:00</Finish></Baseline>
        </Task>
        <Task><UID>2</UID><ID>2</ID><Name>Handover</Name><OutlineLevel>1</OutlineLevel>
          <Start>2026-05-11T08:00:00</Start><Finish>2026-05-11T08:00:00</Finish><Milestone>1</Milestone>
          <Deadline>2026-05-15T08:00:00</Deadline>
        </Task>
        <Task><UID>3</UID><ID>3</ID><Name>Snag</Name><OutlineLevel>1</OutlineLevel>
          <Start>2026-05-11T08:00:00</Start><Finish>2026-05-12T17:00:00</Finish>
        </Task>
      </Tasks>
    </Project>`;
    const parsed = parseMspProject(xml);
    expect(parsed.tasks.map((t) => [t.name, t.deadline])).toEqual([
      ["Roof", "2026-05-01"],
      ["Handover", "2026-05-15"],
      ["Snag", null],
    ]);
    expect(parsed.unsupported.filter((u) => /deadline/i.test(u.field))).toEqual([]);
  });

  it("keeps costs, rates, cost per use and rate tables", () => {
    const base = load("mpxj/task-links-project2019-mspdi.xml");
    const input = toExport(base);
    const [a, b] = input.tasks;
    Object.assign(a!, { cost_amount: 12_345.67, fixed_cost: 500 });
    Object.assign(b!, { cost_amount: 0, fixed_cost: null });
    input.resources = [
      {
        uid: 41,
        name: "Concrete gang",
        type: "work",
        standardRate: 95,
        overtimeRate: 140,
        costPerUse: 250,
        rates: [
          { effectiveFrom: null, standardRate: 85, overtimeRate: 120 },
          { effectiveFrom: "2026-03-15", standardRate: 95, overtimeRate: 140 },
          { effectiveFrom: "2027-01-01", standardRate: 105, overtimeRate: null },
        ],
      },
      {
        uid: 42,
        name: "Concrete C30",
        type: "material",
        standardRate: 300,
        costPerUse: null,
        rates: [{ effectiveFrom: null, standardRate: 300, overtimeRate: null }],
      },
      { uid: 43, name: "Permit", type: "cost", costPerUse: 1500 },
    ];
    input.assignments = [
      { taskUid: a!.uid, resourceUid: 41, units: 1, workHours: 40, cost: 3_650.5 },
      { taskUid: a!.uid, resourceUid: 42, units: 25, cost: 7_500 },
      { taskUid: b!.uid, resourceUid: 43, units: 1, cost: 1_500 },
    ];
    const xml = exportMspXml(input);
    // Microsoft Project keeps money in hundredths and rates as plain amounts.
    expect(xml).toContain("<Cost>1234567</Cost>");
    expect(xml).toContain("<FixedCost>50000</FixedCost>");
    expect(xml).toContain("<CostPerUse>25000</CostPerUse>");
    expect(xml).toContain("<Cost>365050</Cost>");
    expect(xml).toContain("<StandardRate>95</StandardRate>");
    expect(xml).toContain("<StandardRateFormat>8</StandardRateFormat>");
    expect(xml).toContain("<RatesFrom>1984-01-01T00:00:00</RatesFrom>");
    expect(xml).toContain("<RatesTo>2026-03-14T23:59:00</RatesTo>");
    expect(xml).toContain("<RatesFrom>2026-03-15T00:00:00</RatesFrom>");
    expect(xml).toContain("<RatesTo>2049-12-31T23:59:00</RatesTo>");

    const again = parseMspProject(xml);
    const byUid = new Map(again.tasks.map((t) => [t.uid, t]));
    expect(byUid.get(a!.uid)?.cost).toBe(12_345.67);
    expect(byUid.get(b!.uid)?.cost).toBe(0);
    const res = new Map(again.resources.map((r) => [r.uid, r]));
    expect(res.get(41)).toMatchObject({
      type: "work",
      standardRate: 95,
      overtimeRate: 140,
      costPerUse: 250,
      rates: [
        { effectiveFrom: null, standardRate: 85, overtimeRate: 120 },
        { effectiveFrom: "2026-03-15", standardRate: 95, overtimeRate: 140 },
        { effectiveFrom: "2027-01-01", standardRate: 105, overtimeRate: null },
      ],
    });
    expect(res.get(42)).toMatchObject({
      type: "material",
      standardRate: 300,
      costPerUse: null,
      rates: [{ effectiveFrom: null, standardRate: 300, overtimeRate: null }],
    });
    expect(res.get(43)).toMatchObject({ type: "cost", standardRate: null, costPerUse: 1500 });
    expect(res.get(43)?.rates).toBeUndefined();
    // Resource and assignment costs are recalculated by cost loading, not "unsupported".
    expect(again.unsupported.some((u) => u.field === "Cost" || u.field.startsWith("Rate"))).toBe(false);
    // And a second trip changes nothing.
    expect(parseMspProject(exportMspXml(toExport(again))).resources).toEqual(again.resources);
  });

  it("reads Microsoft Project money in hundredths (MPX via MPXJ) and writes it back", () => {
    const first = load("sample.mpx");
    const res = new Map(first.resources.map((r) => [r.name, r]));
    // sample.mpx: £10/h, £20/h overtime, £30 per use; £5/h, £10/h, £15.
    expect(res.get("First Resource")).toMatchObject({ standardRate: 10, overtimeRate: 20, costPerUse: 30 });
    expect(res.get("Second Resource")).toMatchObject({ standardRate: 5, overtimeRate: 10, costPerUse: 15 });
    expect(first.tasks.find((t) => t.name === "First Task")?.cost).toBe(3526.25);
    const again = parseMspProject(exportMspXml(toExport(first)));
    const pick = (p: CanonicalSchedule) => ({
      costs: p.tasks.map((t) => [t.name, t.cost]),
      resources: p.resources.map((r) => [r.name, r.standardRate, r.overtimeRate ?? null, r.costPerUse ?? null]),
    });
    expect(pick(again)).toEqual(pick(first));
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

/** A Project file with custom fields: formulas, a rollup, every value type. */
const FIELDS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Name>Fields</Name>
  <MinutesPerDay>480</MinutesPerDay>
  <ExtendedAttributes>
    <ExtendedAttribute>
      <FieldID>188743731</FieldID>
      <FieldName>Text1</FieldName>
      <Alias>Schedule RAG</Alias>
      <Formula>IIf([Total Slack] &lt; 0, "Late", IIf([Number1] &gt; 3, "Watch", "On time"))</Formula>
      <CalculationType>2</CalculationType>
    </ExtendedAttribute>
    <ExtendedAttribute>
      <FieldID>188743767</FieldID>
      <FieldName>Number1</FieldName>
      <Alias>Risk score</Alias>
      <CalculationType>1</CalculationType>
      <RollupType>3</RollupType>
    </ExtendedAttribute>
    <ExtendedAttribute>
      <FieldID>188743768</FieldID>
      <FieldName>Number2</FieldName>
      <Alias>Days to go</Alias>
      <Formula>ProjDateDiff([Current Date], [Finish]) / 480</Formula>
    </ExtendedAttribute>
    <ExtendedAttribute>
      <FieldID>188743734</FieldID>
      <FieldName>Text2</FieldName>
      <Alias>Quarter</Alias>
      <Formula>"Q" &amp; DatePart("q", [Finish])</Formula>
    </ExtendedAttribute>
    <ExtendedAttribute>
      <FieldID>188743786</FieldID>
      <FieldName>Cost1</FieldName>
      <Alias>Contingency</Alias>
    </ExtendedAttribute>
    <ExtendedAttribute>
      <FieldID>188743752</FieldID>
      <FieldName>Flag1</FieldName>
      <Alias>Long lead</Alias>
    </ExtendedAttribute>
    <ExtendedAttribute>
      <FieldID>188743945</FieldID>
      <FieldName>Date1</FieldName>
      <Alias>Permit date</Alias>
    </ExtendedAttribute>
    <ExtendedAttribute>
      <FieldID>205520904</FieldID>
      <FieldName>Text1</FieldName>
      <Alias>Trade</Alias>
    </ExtendedAttribute>
  </ExtendedAttributes>
  <Calendars>
    <Calendar><UID>1</UID><Name>Standard</Name><IsBaseCalendar>1</IsBaseCalendar></Calendar>
  </Calendars>
  <Tasks>
    <Task>
      <UID>1</UID><ID>1</ID><Name>Foundations</Name><OutlineLevel>1</OutlineLevel>
      <Start>2026-03-02T08:00:00</Start><Finish>2026-03-13T17:00:00</Finish>
      <ExtendedAttribute><FieldID>188743731</FieldID><Value>On time</Value></ExtendedAttribute>
      <ExtendedAttribute><FieldID>188743767</FieldID><Value>4</Value></ExtendedAttribute>
      <ExtendedAttribute><FieldID>188743734</FieldID><Value>Q1</Value></ExtendedAttribute>
      <ExtendedAttribute><FieldID>188743786</FieldID><Value>150000</Value></ExtendedAttribute>
      <ExtendedAttribute><FieldID>188743752</FieldID><Value>1</Value></ExtendedAttribute>
      <ExtendedAttribute><FieldID>188743945</FieldID><Value>2026-02-20T08:00:00</Value></ExtendedAttribute>
    </Task>
    <Task>
      <UID>2</UID><ID>2</ID><Name>Frame</Name><OutlineLevel>1</OutlineLevel>
      <Start>2026-03-16T08:00:00</Start><Finish>2026-03-27T17:00:00</Finish>
      <ExtendedAttribute><FieldID>188743767</FieldID><Value>1.5</Value></ExtendedAttribute>
      <ExtendedAttribute><FieldID>188743752</FieldID><Value>0</Value></ExtendedAttribute>
    </Task>
  </Tasks>
</Project>`;

/** Field definitions and values as the importer reads them. */
function fieldsOf(parsed: CanonicalSchedule) {
  return {
    defs: (parsed.customFieldDefs ?? []).map((d) => ({
      label: d.label,
      type: d.fieldType,
      formula: d.formula,
      rollup: d.rollup,
    })),
    values: parsed.tasks.map((t) => ({ name: t.name, ...t.customFields })),
  };
}

/** Canonical schedule with custom fields → exporter input (values as pm-tu stores them). */
function toExportWithFields(parsed: CanonicalSchedule): Parameters<typeof exportMspXml>[0] {
  const defs = (parsed.customFieldDefs ?? []).map((d) => ({
    key: d.key,
    label: d.label,
    field_type: d.fieldType,
    formula: d.formula,
    rollup: d.rollup === "none" ? null : d.rollup,
  }));
  const values: Record<string, Record<string, string | number | boolean | null>> = {};
  for (const t of parsed.tasks) {
    const row: Record<string, string | number | boolean | null> = {};
    for (const d of defs) {
      const v = t.customFields[d.key];
      if (v == null) continue;
      row[d.key] = d.field_type === "flag" ? v === "1" : d.field_type === "number" || d.field_type === "cost" ? Number(v) : v;
    }
    values[String(t.uid)] = row;
  }
  return { ...toExport(parsed), customFields: { defs, values } };
}

describe("custom fields (Project <ExtendedAttributes>) round trip", () => {
  it("reads definitions, formulas, rollups and values", () => {
    const first = parseMspProject(FIELDS_XML);
    expect(fieldsOf(first).defs).toEqual([
      {
        label: "Schedule RAG",
        type: "text",
        // [Number1] is named by its alias in pm-tu.
        formula: 'IIf([Total Slack] < 0, "Late", IIf([Risk score] > 3, "Watch", "On time"))',
        rollup: "none",
      },
      { label: "Risk score", type: "number", formula: null, rollup: "sum" },
      // Minutes per day taken out: pm-tu counts working days.
      { label: "Days to go", type: "number", formula: "ProjDateDiff([Current Date], [Finish])", rollup: "none" },
      // DatePart is not available: typed-in, with the file's values.
      { label: "Quarter", type: "text", formula: null, rollup: "none" },
      { label: "Contingency", type: "cost", formula: null, rollup: "none" },
      { label: "Long lead", type: "flag", formula: null, rollup: "none" },
      { label: "Permit date", type: "date", formula: null, rollup: "none" },
    ]);
    expect(fieldsOf(first).values).toEqual([
      {
        name: "Foundations",
        "Schedule RAG": "On time",
        "Risk score": "4",
        Quarter: "Q1",
        // Money in hundredths, like <Cost>.
        Contingency: "1500",
        "Long lead": "1",
        "Permit date": "2026-02-20",
      },
      { name: "Frame", "Risk score": "1.5", "Long lead": "0" },
    ]);
    // The import report says what to change, in plain words.
    const report = first.warnings.join("\n");
    expect(report).toMatch(/“Quarter” \(Text2\): its formula uses DatePart, which pm-tu does not have\./);
    expect(report).toMatch(/Use Year, Month, Day or Weekday instead of DatePart\./);
    expect(report).toMatch(/“Days to go”: Microsoft Project counts durations in minutes; pm-tu counts working days, so “\/480” was taken out\./);
    expect(report).toMatch(/1 resource or outline-code custom field\(s\) were not imported/);
    // The definitions are read, not listed as unsupported project fields.
    expect(first.unsupported.map((u) => u.field)).not.toContain("ExtendedAttributes");
  });

  it("writes definitions and values, and reads them back the same", () => {
    const first = parseMspProject(FIELDS_XML);
    const xml = exportMspXml(toExportWithFields(first));
    expect(xml).toContain("<ExtendedAttributes>");
    expect(xml).toContain("<FieldName>Text1</FieldName>");
    expect(xml).toContain("<Alias>Schedule RAG</Alias>");
    expect(xml).toContain(
      "<Formula>IIf([Total Slack] &lt; 0, &quot;Late&quot;, IIf([Risk score] &gt; 3, &quot;Watch&quot;, &quot;On time&quot;))</Formula>"
    );
    // Risk score sums to summary tasks.
    expect(xml).toMatch(/<Alias>Risk score<\/Alias>\s*<RollupType>3<\/RollupType>\s*<CalculationType>1<\/CalculationType>/);
    // Cost back in hundredths; flags 1/0; dates with a time.
    expect(xml).toMatch(/<FieldID>188743786<\/FieldID>\s*<Value>150000<\/Value>/);
    expect(xml).toMatch(/<FieldID>188743752<\/FieldID>\s*<Value>0<\/Value>/);
    expect(xml).toMatch(/<FieldID>188743945<\/FieldID>\s*<Value>2026-02-20T08:00:00<\/Value>/);
    const again = parseMspProject(xml);
    expect(fieldsOf(again)).toEqual(fieldsOf(first));
    expect(again.warnings.join("\n")).not.toMatch(/does not have/);
  });

  it("goes through the whole importer the same way (parseSchedule)", () => {
    const res = parseSchedule("fields.xml", new TextEncoder().encode(FIELDS_XML));
    if (!res.ok) throw new Error(res.error);
    expect(res.parsed.customFieldDefs?.map((d) => d.label)).toEqual([
      "Schedule RAG",
      "Risk score",
      "Days to go",
      "Quarter",
      "Contingency",
      "Long lead",
      "Permit date",
    ]);
  });
});

describe("Project XML follows the MSPDI schema's element order", () => {
  /** Every optional element the exporter writes, on at least one task. */
  function everything() {
    const input = toExportWithFields(parseMspProject(FIELDS_XML));
    const [a, b] = input.tasks;
    Object.assign(a!, {
      description: "Pour & cure",
      calendarUid: 1,
      constraint_type: "SNET",
      constraint_date: "2026-02-02",
      deadline: "2026-03-01",
      cost_amount: 12_345.67,
      fixed_cost: 500,
      actual_start: "2026-02-02",
      actual_finish: "2026-02-06",
      effort_type: "fixed_work",
      work_hours: 80,
      overtime_hours: 8,
      baseline_start: "2026-02-02",
      baseline_due: "2026-02-13",
      segments: [
        { start: "2026-02-02", finish: "2026-02-04" },
        { start: "2026-02-09", finish: "2026-02-13" },
      ],
      dependencies: [],
    });
    Object.assign(b!, {
      summary: true,
      recurring: true,
      dependencies: [{ predUid: a!.uid, type: "SS", lag_days: 2 }],
    });
    input.calendars = [
      {
        uid: 1,
        name: "Site",
        isBase: true,
        hoursPerDay: 8,
        weekdays: [false, true, true, true, true, true, false],
        exceptions: [{ name: "Site holiday", date: "2026-02-16", working: false }],
      },
    ];
    input.resources = [
      {
        uid: 41,
        name: "Concrete gang",
        type: "work",
        standardRate: 95,
        overtimeRate: 140,
        costPerUse: 250,
        rates: [
          { effectiveFrom: null, standardRate: 85, overtimeRate: 120 },
          { effectiveFrom: "2026-03-15", standardRate: 95, overtimeRate: 140 },
        ],
      },
    ];
    input.assignments = [
      {
        taskUid: a!.uid,
        resourceUid: 41,
        units: 1,
        workHours: 80,
        overtimeHours: 8,
        cost: 3_650.5,
        contour: "back_loaded",
        splitDays: [
          { date: "2026-02-02", hours: 8 },
          { date: "2026-02-09", hours: 8 },
        ],
      },
    ];
    return { input, taskUid: a!.uid };
  }

  it("reads the Task sequence from MPXJ's copy of Microsoft's schema", () => {
    const task = MSPDI.types.get("Project$Tasks$Task")!.order;
    const at = (name: string) => task.indexOf(name);
    expect(at("ExtendedAttribute")).toBeGreaterThan(at("PredecessorLink"));
    // The 1.22.0 export had these two the wrong way round.
    expect(at("ExtendedAttribute")).toBeLessThan(at("Baseline"));
    expect(at("WBS")).toBeLessThan(at("OutlineLevel"));
    expect(at("ConstraintType")).toBeLessThan(at("CalendarUID"));
    expect(at("CalendarUID")).toBeLessThan(at("ConstraintDate"));
  });

  it("writes every optional element in order, and reads it all back", () => {
    const { input, taskUid } = everything();
    const xml = exportMspXml(input); // validated by the wrapper
    const task = xml.match(new RegExp(`<Task>\\s*<UID>${taskUid}</UID>[\\s\\S]*?</Task>`))![0];
    for (const name of [
      "Notes",
      "CalendarUID",
      "ConstraintDate",
      "Deadline",
      "FixedCost",
      "OvertimeWork",
      "ActualFinish",
      "ExtendedAttribute",
      "Baseline",
    ]) {
      expect(task).toContain(`<${name}>`);
    }
    expect(task.indexOf("<ExtendedAttribute>")).toBeLessThan(task.indexOf("<Baseline>"));
    expect(xml).toContain("<Recurring>1</Recurring>");
    expect(xml).toContain("<PredecessorLink>");
    expect(xml).toContain("<TimephasedData>");
    expect(xml).not.toContain("<HoursPerDay>");

    const again = parseMspProject(xml);
    const back = again.tasks.find((t) => t.uid === taskUid)!;
    expect(back).toMatchObject({
      notes: "Pour & cure",
      calendarUid: 1,
      constraintDate: "2026-02-02",
      deadline: "2026-03-01",
      baselineStart: "2026-02-02",
      baselineFinish: "2026-02-13",
      workHours: 80,
      overtimeHours: 8,
    });
    expect(again.minutesPerDay).toBe(480);
    expect(fieldsOf(again)).toEqual(fieldsOf(parseMspProject(FIELDS_XML)));
  });

  it("fails an element out of sequence, an unknown element and a repeat", () => {
    const { input, taskUid } = everything();
    const good = writeMspXml(input);
    expect(validateMspdi(good, MSPDI)).toEqual([]);

    // The task's Baseline back before its ExtendedAttributes (the 1.22.0 order).
    const task = good.match(new RegExp(`<Task>\\s*<UID>${taskUid}</UID>[\\s\\S]*?</Task>`))![0];
    const values = task.match(/(?:\s*<ExtendedAttribute>[\s\S]*?<\/ExtendedAttribute>)+/)![0];
    const baseline = task.match(/\s*<Baseline>[\s\S]*?<\/Baseline>/)![0];
    const swapped = good.replace(task, task.replace(values, "").replace(baseline, baseline + values));
    expect(swapped).not.toBe(good);
    const problems = validateMspdi(swapped, MSPDI);
    expect(problems.length).toBeGreaterThan(0);
    for (const p of problems) {
      expect(p).toMatchObject({
        path: "Project/Tasks/Task/ExtendedAttribute",
        message: "<ExtendedAttribute> comes after <Baseline>, but the schema puts it before",
      });
    }

    const unknown = good.replace("<MinutesPerDay>480</MinutesPerDay>", "$&\n  <HoursPerDay>8</HoursPerDay>");
    expect(validateMspdi(unknown, MSPDI)).toEqual([
      expect.objectContaining({
        path: "Project/HoursPerDay",
        message: "<HoursPerDay> is not an element of <Project> in the schema",
      }),
    ]);

    const twice = good.replace(/<Milestone>0<\/Milestone>/, "$&<Milestone>0</Milestone>");
    expect(validateMspdi(twice, MSPDI).map((p) => p.message)).toEqual([
      "<Milestone> appears more than once (the schema allows one)",
    ]);

    const wrongNs = good.replace('xmlns="http://schemas.microsoft.com/project"', 'xmlns="urn:other"');
    expect(validateMspdi(wrongNs, MSPDI).map((p) => p.message)).toEqual([
      'namespace is "urn:other", expected "http://schemas.microsoft.com/project"',
    ]);
  });
});
