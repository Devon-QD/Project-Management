/**
 * Release D (overtime) must not change a schedule that has no overtime.
 *
 * One fixture project (flat, contoured and hand-typed hours, a split task,
 * a 6-day crew calendar, rate tables with an overtime rate that is never
 * used, a material and a cost resource) is run through every engine that
 * overtime touches: effort (durations and hours), the timephased spreader,
 * cost loading, over-allocation and levelling. The expected numbers were
 * recorded from 1.19.0, before overtime was planned, and the same run with
 * `overtime_hours` set to 0 or null must give exactly the same answer.
 */
import { describe, expect, it } from "vitest";

import { costLoad, type CostAssignment, type CostRate, type CostResource, type CostTask } from "@/lib/schedule/cost-loading";
import { applyEffortEdit, seedEffortState, type EffortEdit } from "@/lib/schedule/effort";
import { levelResources } from "@/lib/schedule/leveling";
import { resourceOverallocation, type OverallocAssignment } from "@/lib/schedule/overallocation";
import { spreadAssignment, type DayHours } from "@/lib/schedule/timephased";
import type { WorkCalendar } from "@/lib/working-days";

/** Monday to Saturday. */
const SIX_DAY: WorkCalendar = {
  weekdays: [false, true, true, true, true, true, true],
  exceptions: [],
};

type Fx = {
  id: string;
  start: string;
  finish: string;
  segments?: { start: string; finish: string }[];
  links?: { id: string }[];
};

const TASKS: Fx[] = [
  { id: "dig", start: "2027-03-01", finish: "2027-03-12" },
  { id: "pour", start: "2027-03-15", finish: "2027-03-19", links: [{ id: "dig" }] },
  {
    id: "wall",
    start: "2027-03-08",
    finish: "2027-03-26",
    segments: [
      { start: "2027-03-08", finish: "2027-03-12" },
      { start: "2027-03-22", finish: "2027-03-26" },
    ],
  },
  { id: "roof", start: "2027-03-22", finish: "2027-04-02", links: [{ id: "pour" }] },
  { id: "fit", start: "2027-03-29", finish: "2027-04-09" },
];

const RESOURCES: (CostResource & { name: string; max_units?: number | null })[] = [
  { id: "crew", name: "Concrete crew", type: "work", standard_rate: 100 },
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
  { date: "2027-04-02", hours: 2 },
];

type Ax = CostAssignment & { id: string };

const ASSIGNMENTS: Ax[] = [
  { id: "a1", task_id: "dig", resource_id: "crew", units: 1, work_hours: 80 },
  { id: "a2", task_id: "dig", resource_id: "carp", units: 0.5, work_hours: null },
  { id: "a3", task_id: "pour", resource_id: "crew", units: 2, work_hours: 80, contour: "bell" },
  { id: "a4", task_id: "pour", resource_id: "rmc", units: 42 },
  { id: "a5", task_id: "wall", resource_id: "carp", units: 1.5, work_hours: 120 },
  { id: "a6", task_id: "roof", resource_id: "carp", units: 1, work_hours: 96, contour: "back_loaded", days: TYPED },
  { id: "a7", task_id: "roof", resource_id: "permit", units: 1 },
  { id: "a8", task_id: "fit", resource_id: "elec", units: 1, work_hours: 72, contour: "front_loaded" },
  { id: "a9", task_id: "fit", resource_id: "crew", units: 0.25, work_hours: null },
];

const calendarOf = (id: string | null | undefined) => (id === "six" ? SIX_DAY : null);

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Every engine's answer for the fixture, with `ot` as each assignment's overtime field. */
function run(ot: (a: Ax) => Partial<Pick<CostAssignment, "overtime_hours">>) {
  const assignments = ASSIGNMENTS.map((a) => ({ ...a, ...ot(a) }));
  const tasks: CostTask[] = TASKS.map((t) => ({
    id: t.id,
    start_date: t.start,
    end_date: t.finish,
    segments: t.segments ?? null,
  }));

  // Timephased spread of each work assignment.
  const spreads = assignments
    .filter((a) => RESOURCES.find((r) => r.id === a.resource_id)?.type === "work")
    .map((a) => {
      const t = TASKS.find((x) => x.id === a.task_id)!;
      const res = RESOURCES.find((r) => r.id === a.resource_id)!;
      const s = spreadAssignment(a, { start: t.start, finish: t.finish, segments: t.segments ?? null }, {
        resource: calendarOf(res.calendar_id),
        hoursPerDay: 8,
      });
      return {
        id: a.id,
        work: round(s.work),
        overtime: round(s.overtime),
        days: s.days.length,
        first: s.days[0]?.date,
        last: s.days.at(-1)?.date,
        peak: round(Math.max(...s.days.map((d) => d.hours))),
        units: round(s.days.reduce((n, d) => n + d.units, 0)),
      };
    });

  const cost = costLoad({
    tasks,
    resources: RESOURCES,
    assignments,
    rates: RATES,
    resourceCalendar: (r) => calendarOf(r.calendar_id),
    today: "2027-03-01",
  });

  const over = resourceOverallocation({
    tasks: TASKS.map((t) => ({ id: t.id, start_date: t.start, end_date: t.finish })),
    resources: RESOURCES.map((r) => ({ ...r, max_units: r.max_units ?? null, calendar_id: r.calendar_id ?? null })),
    assignments: assignments as OverallocAssignment[],
    calendars: {
      byId: (id) => calendarOf(id),
      projectDefault: () => null,
      hoursPerDay: () => 8,
      segments: (t) => TASKS.find((x) => x.id === t.id)?.segments ?? null,
    },
  });

  const level = levelResources({
    tasks: TASKS.map((t) => ({
      id: t.id,
      title: t.id,
      start: t.start,
      finish: t.finish,
      links: t.links ?? [],
      segments: t.segments ?? null,
    })),
    resources: RESOURCES.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      max_units: r.max_units ?? null,
      calendar: calendarOf(r.calendar_id),
    })),
    assignments,
    projectCalendar: null,
    options: { mode: "allow_finish" },
  });

  // Effort: the drawer's maths on one task, edit by edit.
  const edits: EffortEdit[] = [
    { kind: "units", resourceId: "crew", units: 1.5 },
    { kind: "type", type: "fixed_units" },
    { kind: "work", resourceId: "crew", workHours: 100 },
    { kind: "add", resourceId: "carp", units: 0.5 },
    { kind: "effortDriven", on: true },
    { kind: "add", resourceId: "elec", units: 1 },
    { kind: "remove", resourceId: "carp" },
    { kind: "type", type: "fixed_work" },
    { kind: "duration", durationDays: 7 },
    { kind: "totalWork", workHours: 150 },
    { kind: "type", type: "fixed_duration" },
    { kind: "totalWork", workHours: 90 },
    { kind: "duration", durationDays: 4 },
  ];
  let state = seedEffortState({
    type: "fixed_duration",
    durationDays: 10,
    hoursPerDay: 8,
    assignments: [{ resource_id: "crew", units: 1, work_hours: 80, ...ot(ASSIGNMENTS[0]!) }],
  });
  const effort = [`${state.durationDays}d ${state.workHours}h`];
  for (const e of edits) {
    state = applyEffortEdit(state, e);
    effort.push(
      `${state.durationDays}d ${state.workHours}h ${state.assignments.map((a) => `${a.resource_id}:${a.units}/${a.work_hours}`).join(",")}`
    );
  }

  return {
    spreads,
    cost: {
      total: cost.total,
      byTask: cost.byTask,
      byWeek: cost.byWeek,
      byAssignment: cost.byAssignment.map((a) => [a.task_id, a.resource_id, a.cost, a.hours, a.quantity]),
      days: cost.byDay.length,
    },
    over: {
      cells: over.cells.length,
      over: over.over.map((c) => `${c.resourceId} ${c.date} ${round(c.units)}`),
      hours: round(over.cells.reduce((n, c) => n + c.hours, 0)),
    },
    level: {
      moves: level.moves.map((m) => `${m.taskId} ${m.to.start}..${m.to.finish}`),
      finish: level.finish,
    },
    effort,
  };
}

describe("a schedule with no overtime is unchanged by release D", () => {
  it("gives the numbers 1.19.0 gave", () => {
    const got = run(() => ({}));
    expect(JSON.stringify(got)).toBe(JSON.stringify(EXPECTED));
  });

  it("gives the same answer with overtime 0 or empty", () => {
    const none = JSON.stringify(run(() => ({})));
    expect(JSON.stringify(run(() => ({ overtime_hours: 0 })))).toBe(none);
    expect(JSON.stringify(run(() => ({ overtime_hours: null })))).toBe(none);
  });
});

// Recorded from 1.19.0 (b62deba) by running `run(() => ({}))`.
const EXPECTED = {
  spreads: [
    {
      id: "a1",
      work: 80,
      overtime: 0,
      days: 10,
      first: "2027-03-01",
      last: "2027-03-12",
      peak: 8,
      units: 10,
    },
    {
      id: "a2",
      work: 44,
      overtime: 0,
      days: 11,
      first: "2027-03-01",
      last: "2027-03-12",
      peak: 4,
      units: 5.5,
    },
    {
      id: "a3",
      work: 80,
      overtime: 0,
      days: 5,
      first: "2027-03-15",
      last: "2027-03-19",
      peak: 32,
      units: 10,
    },
    {
      id: "a5",
      work: 120,
      overtime: 0,
      days: 10,
      first: "2027-03-08",
      last: "2027-03-26",
      peak: 12,
      units: 15,
    },
    {
      id: "a6",
      work: 96,
      overtime: 0,
      days: 11,
      first: "2027-03-22",
      last: "2027-04-02",
      peak: 18.261,
      units: 12,
    },
    {
      id: "a8",
      work: 72,
      overtime: 0,
      days: 9,
      first: "2027-03-29",
      last: "2027-04-09",
      peak: 13.333,
      units: 9,
    },
    {
      id: "a9",
      work: 18,
      overtime: 0,
      days: 9,
      first: "2027-03-29",
      last: "2027-04-09",
      peak: 2,
      units: 2.25,
    },
  ],
  cost: {
    total: 89630,
    byTask: { dig: 11520, pour: 48460, wall: 9600, roof: 9180, fit: 10870 },
    byWeek: [
      { week: "2027-03-01", cost: 5920 },
      { week: "2027-03-08", cost: 10400 },
      { week: "2027-03-15", cost: 48460 },
      { week: "2027-03-22", cost: 9258.26 },
      { week: "2027-03-29", cost: 11731.74 },
      { week: "2027-04-05", cost: 3860 },
    ],
    byAssignment: [
      ["dig", "crew", 8000, 80, null],
      ["dig", "carp", 3520, 44, null],
      ["pour", "crew", 8560, 80, null],
      ["pour", "rmc", 39900, null, 42],
      ["wall", "carp", 9600, 120, null],
      ["roof", "carp", 7680, 96, null],
      ["roof", "permit", 1500, null, 1],
      ["fit", "elec", 8890, 72, null],
      ["fit", "crew", 1980, 18, null],
    ],
    days: 32,
  },
  over: {
    cells: 55,
    over: [
      "carp 2027-03-24 2.025",
      "carp 2027-03-25 2.47",
      "carp 2027-03-26 2.641",
      "carp 2027-03-31 2.283",
      "crew 2027-03-16 2.4",
      "crew 2027-03-17 4",
      "crew 2027-03-18 2.4",
      "elec 2027-03-29 1.667",
      "elec 2027-03-31 1.667",
      "elec 2027-04-01 1.542",
      "elec 2027-04-02 1.25",
      "elec 2027-04-05 1.042",
    ],
    hours: 510,
  },
  level: {
    moves: ["roof 2027-03-25..2027-04-07"],
    finish: { before: "2027-04-09", after: "2027-04-09", days: 0 },
  },
  effort: [
    "10d 80h",
    "10d 120h crew:1.5/120",
    "10d 120h crew:1.5/120",
    "9d 100h crew:1.5/100",
    "9d 136h crew:1.5/100,carp:0.5/36",
    "9d 136h crew:1.5/100,carp:0.5/36",
    "6d 136h crew:1.5/68,carp:0.5/22.67,elec:1/45.33",
    "7d 136h crew:1.5/81.6,elec:1/54.4",
    "7d 136h crew:1.5/81.6,elec:1/54.4",
    "7d 136h crew:1.4571/81.6,elec:0.9714/54.4",
    "8d 150h crew:1.4571/90,elec:0.9714/60",
    "8d 150h crew:1.4571/90,elec:0.9714/60",
    "8d 90h crew:0.8438/54,elec:0.5625/36",
    "4d 45h crew:0.8438/27,elec:0.5625/18",
  ],
};
