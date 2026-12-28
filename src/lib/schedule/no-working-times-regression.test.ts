/**
 * Release H (calendar working times) must not change anything for a
 * calendar that has no working times.
 *
 * Every engine that per-day hours touch (effort, the timephased spreader,
 * cost loading, over-allocation, levelling and Recover the finish) runs on
 * two fixtures:
 *
 * 1. A small project with every shape the engines know: flat, contoured and
 *    hand-typed hours, overtime, a split task, empty work (duration × hours
 *    per day × units), a 6-day crew calendar, a 10 h/day task calendar, a
 *    calendar with a holiday and a worked Saturday, rate tables, a material
 *    and a cost resource.
 * 2. The sample Project XML files (the QA sample and the MPXJ 2019 MSPDI
 *    file), read with their calendars as weekdays and exceptions only.
 *
 * The full answers (every day's hours and units, unrounded) were recorded
 * from 1.22.0 (b173fcb), before working times existed, in
 * `__fixtures__/no-working-times.json`. They must stay byte-for-byte the same.
 * Recover the finish changed on purpose in 1.57 (recover-network.ts): in the
 * small project it used to claim three days while the finish did not move.
 */
import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  costLoad,
  type CostAssignment,
  type CostRate,
  type CostResource,
  type CostTask,
} from "@/lib/schedule/cost-loading";
import {
  applyEffortEdit,
  finishFromDuration,
  seedEffortState,
  workingDurationDays,
  type EffortEdit,
} from "@/lib/schedule/effort";
import { levelResources } from "@/lib/schedule/leveling";
import { resourceOverallocation, type OverallocAssignment } from "@/lib/schedule/overallocation";
import { planRecovery } from "@/lib/schedule/recover-finish";
import { contourDuration, spreadAssignment, type DayHours } from "@/lib/schedule/timephased";
import type { WorkCalendar } from "@/lib/working-days";
import { parseMspProject, sampleMspXml } from "@/modules/schedule/import/msp-xml";

const SIX_DAY: WorkCalendar = {
  weekdays: [false, true, true, true, true, true, true],
  exceptions: [],
};

/** Mon–Fri with a holiday on Wed 17 Mar and a worked Saturday 27 Mar. */
const SITE: WorkCalendar = {
  weekdays: [false, true, true, true, true, true, false],
  exceptions: [
    { date: "2027-03-17", working: false },
    { date: "2027-03-27", working: true },
  ],
};

const CALS: Record<string, { cal: WorkCalendar; hpd: number }> = {
  six: { cal: SIX_DAY, hpd: 8 },
  site: { cal: SITE, hpd: 10 },
};

type Fx = {
  id: string;
  start: string;
  finish: string;
  calendar_id?: string;
  segments?: { start: string; finish: string }[];
  links?: { id: string }[];
};

const TASKS: Fx[] = [
  { id: "dig", start: "2027-03-01", finish: "2027-03-12" },
  { id: "pour", start: "2027-03-15", finish: "2027-03-19", links: [{ id: "dig" }], calendar_id: "site" },
  {
    id: "wall",
    start: "2027-03-08",
    finish: "2027-03-26",
    segments: [
      { start: "2027-03-08", finish: "2027-03-12" },
      { start: "2027-03-22", finish: "2027-03-26" },
    ],
  },
  { id: "roof", start: "2027-03-22", finish: "2027-04-02", links: [{ id: "pour" }], calendar_id: "site" },
  { id: "fit", start: "2027-03-29", finish: "2027-04-09" },
  { id: "weekend", start: "2027-03-20", finish: "2027-03-21" },
];

const RESOURCES: (CostResource & { name: string; max_units?: number | null; max_overtime_week?: number | null })[] = [
  { id: "crew", name: "Concrete crew", type: "work", standard_rate: 100, max_overtime_week: 6 },
  { id: "carp", name: "Carpenters", type: "work", standard_rate: 80, max_units: 2, calendar_id: "six" },
  { id: "elec", name: "Electrician", type: "work", standard_rate: 120, cost_per_use: 250 },
  { id: "rmc", name: "Ready-mix", type: "material", standard_rate: 950 },
  { id: "permit", name: "Permit", type: "cost", cost_per_use: 1500 },
];

const RATES: CostRate[] = [
  { resource_id: "crew", effective_from: null, standard_rate: 100, overtime_rate: 165 },
  { resource_id: "crew", effective_from: "2027-03-17", standard_rate: 110, overtime_rate: 175 },
  { resource_id: "carp", effective_from: null, standard_rate: 80, overtime_rate: null },
  { resource_id: "elec", effective_from: null, standard_rate: 120, overtime_rate: 200 },
  { resource_id: "rmc", effective_from: null, standard_rate: 950 },
];

const TYPED: DayHours[] = [
  { date: "2027-04-01", hours: 10 },
  { date: "2027-04-02", hours: 2, overtime_hours: 1 },
];

type Ax = CostAssignment & { id: string };

const ASSIGNMENTS: Ax[] = [
  { id: "a1", task_id: "dig", resource_id: "crew", units: 1, work_hours: 80 },
  { id: "a2", task_id: "dig", resource_id: "carp", units: 0.5, work_hours: null },
  { id: "a3", task_id: "pour", resource_id: "crew", units: 2, work_hours: 80, contour: "bell" },
  { id: "a4", task_id: "pour", resource_id: "rmc", units: 42 },
  { id: "a5", task_id: "wall", resource_id: "carp", units: 1.5, work_hours: 120, overtime_hours: 12 },
  { id: "a6", task_id: "roof", resource_id: "carp", units: 1, work_hours: 96, contour: "back_loaded", days: TYPED },
  { id: "a7", task_id: "roof", resource_id: "permit", units: 1 },
  { id: "a8", task_id: "fit", resource_id: "elec", units: 1, work_hours: 72, contour: "front_loaded" },
  { id: "a9", task_id: "fit", resource_id: "crew", units: 0.25, work_hours: null },
  { id: "a10", task_id: "pour", resource_id: "elec", units: 1, work_hours: null, overtime_hours: 4 },
  { id: "a11", task_id: "weekend", resource_id: "crew", units: 1, work_hours: 6 },
];

const calOf = (id: string | null | undefined) => (id ? (CALS[id]?.cal ?? null) : null);
const hpdOf = (id: string | null | undefined) => (id ? (CALS[id]?.hpd ?? 8) : 8);
const resOf = (id: string) => RESOURCES.find((r) => r.id === id)!;
const taskOf = (id: string) => TASKS.find((t) => t.id === id)!;

function fixtureProject() {
  const work = ASSIGNMENTS.filter((a) => resOf(a.resource_id).type === "work");
  const spreads = work.map((a) => {
    const t = taskOf(a.task_id);
    const res = resOf(a.resource_id);
    const s = spreadAssignment(a, { start: t.start, finish: t.finish, segments: t.segments ?? null }, {
      task: calOf(t.calendar_id),
      taskOwn: Boolean(t.calendar_id),
      resource: calOf(res.calendar_id),
      hoursPerDay: hpdOf(t.calendar_id),
    });
    return { id: a.id, ...s };
  });

  const tasks: CostTask[] = TASKS.map((t) => ({
    id: t.id,
    start_date: t.start,
    end_date: t.finish,
    segments: t.segments ?? null,
  }));
  const cost = costLoad({
    tasks,
    resources: RESOURCES,
    assignments: ASSIGNMENTS,
    rates: RATES,
    calendarFor: (t) => {
      const id = taskOf(t.id).calendar_id;
      return { calendar: calOf(id), hoursPerDay: hpdOf(id), own: Boolean(id) };
    },
    resourceCalendar: (r) => calOf(r.calendar_id),
    today: "2027-03-01",
  });

  const over = resourceOverallocation({
    tasks: TASKS.map((t) => ({ id: t.id, start_date: t.start, end_date: t.finish, calendar_id: t.calendar_id ?? null })),
    resources: RESOURCES.map((r) => ({
      ...r,
      max_units: r.max_units ?? null,
      calendar_id: r.calendar_id ?? null,
      max_overtime_week: r.max_overtime_week ?? null,
    })),
    assignments: ASSIGNMENTS as OverallocAssignment[],
    calendars: {
      byId: (id) => calOf(id),
      projectDefault: () => null,
      hoursPerDay: (t) => hpdOf(t.calendar_id),
      segments: (t) => taskOf(t.id).segments ?? null,
    },
  });

  const level = levelResources({
    tasks: TASKS.map((t) => ({
      id: t.id,
      title: t.id,
      start: t.start,
      finish: t.finish,
      calendar: calOf(t.calendar_id),
      ownCalendar: Boolean(t.calendar_id),
      hoursPerDay: hpdOf(t.calendar_id),
      links: t.links ?? [],
      segments: t.segments ?? null,
    })),
    resources: RESOURCES.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      max_units: r.max_units ?? null,
      calendar: calOf(r.calendar_id),
    })),
    assignments: ASSIGNMENTS,
    projectCalendar: null,
    options: { mode: "allow_finish" },
  });

  const recover = planRecovery({
    tasks: TASKS.filter((t) => t.id !== "weekend").map((t) => ({
      id: t.id,
      title: t.id,
      start: t.start,
      finish: t.finish,
      calendar: calOf(t.calendar_id),
      ownCalendar: Boolean(t.calendar_id),
      hoursPerDay: hpdOf(t.calendar_id),
      links: t.links ?? [],
      segments: t.segments ?? null,
    })),
    resources: RESOURCES.map((r) => ({ ...r, calendar: calOf(r.calendar_id) })),
    assignments: ASSIGNMENTS.filter((a) => a.task_id !== "weekend"),
    rates: RATES,
    options: { days: 3, statusDate: "2027-03-01" },
  });

  return {
    spreads,
    cost,
    over,
    level: { moves: level.moves, conflicts: level.conflicts },
    recover,
  };
}

/** The drawer's maths, edit by edit, from several starting points. */
function effortRuns() {
  const edits: EffortEdit[] = [
    { kind: "units", resourceId: "crew", units: 1.5 },
    { kind: "type", type: "fixed_units" },
    { kind: "work", resourceId: "crew", workHours: 100 },
    { kind: "add", resourceId: "carp", units: 0.5 },
    { kind: "effortDriven", on: true },
    { kind: "add", resourceId: "elec", units: 1 },
    { kind: "overtime", resourceId: "elec", overtimeHours: 6 },
    { kind: "remove", resourceId: "carp" },
    { kind: "type", type: "fixed_work" },
    { kind: "duration", durationDays: 7 },
    { kind: "totalWork", workHours: 150 },
    { kind: "work", resourceId: "elec", workHours: 30 },
    { kind: "type", type: "fixed_duration" },
    { kind: "totalWork", workHours: 90 },
    { kind: "duration", durationDays: 4 },
    { kind: "quantity", planned: 120, ratePerDay: 9 },
    { kind: "units", resourceId: "crew", units: 2 },
    { kind: "quantity", planned: null, ratePerDay: null },
    { kind: "overtime", resourceId: "elec", overtimeHours: 0 },
    { kind: "remove", resourceId: "elec" },
    { kind: "remove", resourceId: "crew" },
    { kind: "duration", durationDays: 3 },
  ];
  const seeds = [
    { type: "fixed_duration", durationDays: 10, hoursPerDay: 8, assignments: [{ resource_id: "crew", units: 1, work_hours: 80 }] },
    { type: "fixed_units", durationDays: 6, hoursPerDay: 7.5, assignments: [{ resource_id: "crew", units: 0.75, work_hours: null }] },
    {
      type: "fixed_work",
      effortDriven: true,
      durationDays: 9,
      hoursPerDay: 10,
      assignments: [
        { resource_id: "crew", units: 1, work_hours: 90, contour: "bell" },
        { resource_id: "carp", units: 0.5, work_hours: 50, overtime_hours: 5 },
      ],
    },
    { type: "fixed_duration", durationDays: 3, hoursPerDay: null, workHours: 30, assignments: [] },
  ];
  return seeds.map((seed) => {
    let state = seedEffortState(seed);
    const trail = [JSON.stringify(state)];
    for (const e of edits) {
      state = applyEffortEdit(state, e);
      trail.push(JSON.stringify(state));
    }
    return trail;
  });
}

/** Durations, finishes and contoured durations on each calendar. */
function calendarMaths() {
  const out: string[] = [];
  for (const [name, cal] of [["default", null], ["six", SIX_DAY], ["site", SITE]] as const) {
    for (const start of ["2027-03-01", "2027-03-13", "2027-03-16", "2027-03-26"]) {
      for (const days of [1, 3, 8, 15]) {
        const finish = finishFromDuration(start, days, cal);
        out.push(`${name} ${start} +${days} → ${finish} (${workingDurationDays(start, finish, cal)}d)`);
      }
    }
  }
  for (const type of ["fixed_units", "fixed_work", "fixed_duration"]) {
    out.push(
      `${type} ${contourDuration({
        type,
        hoursPerDay: 7.5,
        assignments: [
          { units: 1, work_hours: 60, contour: "bell" },
          { units: 0.5, work_hours: 40, contour: "turtle", overtime_hours: 4 },
          { units: 2, work_hours: 64 },
        ],
      })}`
    );
  }
  return out;
}

/** The sample Project XML files, read with day-only calendars. */
function sampleFiles() {
  const files = [
    { name: "sample", xml: sampleMspXml("QA") },
    {
      name: "mpxj-2019-mspdi",
      xml: fs.readFileSync(
        path.join(process.cwd(), "fixtures/schedule/mpxj/task-links-project2019-mspdi.xml"),
        "utf8"
      ),
    },
  ];
  return files.map(({ name, xml }) => {
    const parsed = parseMspProject(xml);
    const hpd = parsed.minutesPerDay / 60;
    const dayOnly = new Map<number, WorkCalendar>(
      parsed.calendars.map((c) => [
        c.uid,
        { weekdays: c.weekdays.slice(), exceptions: c.exceptions.map((e) => ({ date: e.date, working: e.working })) },
      ])
    );
    const projectCal =
      (parsed.projectCalendarUid != null ? dayOnly.get(parsed.projectCalendarUid) : undefined) ??
      dayOnly.values().next().value ??
      null;
    const tasks = parsed.tasks.filter((t) => t.start);
    const byUid = new Map(tasks.map((t) => [t.uid, t]));
    const calFor = (uid: number | null) => (uid != null ? (dayOnly.get(uid) ?? projectCal) : projectCal);
    const assignments = parsed.assignments
      .filter((a) => byUid.has(a.taskUid))
      .map((a, i) => ({
        id: `x${i}`,
        task_id: String(a.taskUid),
        resource_id: String(a.resourceUid),
        units: a.units,
        work_hours: a.workHours ?? null,
        overtime_hours: a.overtimeHours ?? null,
        contour: a.contour ?? null,
        days: a.days ?? null,
      }));
    const spreads = assignments.map((a) => {
      const t = byUid.get(Number(a.task_id))!;
      return spreadAssignment(
        a,
        { start: t.start, finish: t.finish },
        { task: calFor(t.calendarUid), taskOwn: t.calendarUid != null, hoursPerDay: hpd }
      );
    });
    const resources = parsed.resources.map((r) => ({
      id: String(r.uid),
      name: r.name,
      type: r.type,
      standard_rate: r.standardRate ?? 10,
    }));
    const cost = costLoad({
      tasks: tasks.map((t) => ({ id: String(t.uid), start_date: t.start, end_date: t.finish })),
      resources,
      assignments,
      calendarFor: (t) => {
        const uid = byUid.get(Number(t.id))?.calendarUid ?? null;
        return { calendar: calFor(uid), hoursPerDay: hpd, own: uid != null };
      },
    });
    const over = resourceOverallocation({
      tasks: tasks.map((t) => ({ id: String(t.uid), start_date: t.start, end_date: t.finish })),
      resources,
      assignments,
      calendars: { byId: () => null, projectDefault: () => projectCal, hoursPerDay: () => hpd },
    });
    return { name, hpd, tasks: tasks.length, spreads, cost, over };
  });
}

const FIXTURE = "./__fixtures__/no-working-times.json";

describe("calendars without working times are unchanged by release H", () => {
  it("gives the answers 1.22.0 gave", async () => {
    const got = {
      project: fixtureProject(),
      effort: effortRuns(),
      calendars: calendarMaths(),
      files: sampleFiles(),
    };
    await expect(`${JSON.stringify(got, null, 1)}\n`).toMatchFileSnapshot(FIXTURE);
  });
});
