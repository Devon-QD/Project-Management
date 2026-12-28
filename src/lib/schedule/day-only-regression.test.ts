/**
 * Release I (part-day dates) must not change anything for tasks that are
 * whole days.
 *
 * Every schedule engine runs on the projects the e2e suite builds and on
 * the sample Project XML files:
 *
 * - cpm.ts, auto-schedule.ts (every task automatic, and link warnings with
 *   every task manual), timephased.ts, effort.ts, cost-loading.ts,
 *   overallocation.ts, leveling.ts, progress.ts, recover-finish.ts,
 *   recurrence.ts and segments.ts.
 * - Projects: the demo seed, the CSV programmes the e2e specs import
 *   (auto-scheduling, resource-levelling, overtime-recover, task-split,
 *   working-times and the gantt-drag sample `tt-programme.csv`), and the
 *   QA sample and the MPXJ 2019 MSPDI file. Programmes without resources get
 *   a crew and a part-time fitter, so the resource engines have work to do.
 *
 * The full answers (unrounded) were recorded from 1.24.1 (2728d08), before
 * part-day dates existed, in `__fixtures__/day-only.json`. They must stay
 * byte-for-byte the same. Since 1.32.0 the project header's critical tasks
 * (`progress.critical`) come from the Gantt's critical path
 * (lib/schedule/cpm-inputs.ts). In 1.57 those lists changed on purpose:
 * finished tasks are never critical, started tasks count from their real
 * start, and hand-dated tasks sit on their own dates, as in Project. Recover
 * the finish reads the same path (recover-network.ts).
 */
import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { autoSchedule, linkWarnings, type AutoTask } from "@/lib/schedule/auto-schedule";
import { costLoad, type CostAssignment, type CostResource } from "@/lib/schedule/cost-loading";
import {
  computeCpm,
  cpmConstraintOffset,
  cpmDeadlineOffset,
  cpmDurationDays,
  type CpmLink,
} from "@/lib/schedule/cpm";
import {
  applyEffortEdit,
  effortClock,
  finishFromDuration,
  seedEffortState,
  workingDurationDays,
  type EffortEdit,
} from "@/lib/schedule/effort";
import { levelResources } from "@/lib/schedule/leveling";
import { resourceOverallocation, type OverallocAssignment } from "@/lib/schedule/overallocation";
import { scheduleCpmInput } from "@/lib/schedule/cpm-inputs";
import {
  isoDay,
  overdueTasks,
  plannedPctAt,
  sCurve,
  scheduleVariance,
  weightedPctComplete,
} from "@/lib/schedule/progress";
import { planRecovery } from "@/lib/schedule/recover-finish";
import { generateOccurrences, type RecurrencePattern } from "@/lib/schedule/recurrence";
import {
  addPause,
  fitSegmentsToDates,
  rescheduleRemaining,
  segmentDayTest,
} from "@/lib/schedule/segments";
import { spreadAssignment } from "@/lib/schedule/timephased";
import { toTimedWorkCalendar, type TimedWorkCalendar } from "@/lib/schedule/working-time";
import { countWorkingDays, type WorkCalendar } from "@/lib/working-days";
import { parseCsvSchedule } from "@/modules/schedule/import/csv-schedule";
import { parseMspProject, sampleMspXml } from "@/modules/schedule/import/msp-xml";
import type { CanonicalSchedule } from "@/modules/schedule/import/types";
import type { Task } from "@/modules/tasks/store";

const MON = "2027-03-01";
const STATUS = "2027-03-10";

function iso(addDays: number, from = MON) {
  const d = new Date(`${from}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + addDays);
  return d.toISOString().slice(0, 10);
}

const csv = (rows: string[]) => parseCsvSchedule(rows.join("\n"));

/** The CSV programmes the e2e specs import, on a fixed Monday. */
function e2eProgrammes(): { name: string; parsed: CanonicalSchedule }[] {
  return [
    {
      name: "auto-scheduling",
      parsed: csv([
        "ID,Name,WBS,Start,Finish,%,Predecessors",
        `1,Excavate,1,${iso(0)},${iso(4)},0,`,
        `2,Pour footings,2,${iso(9)},${iso(11)},0,1`,
        `3,Steel fix,3,${iso(7)},${iso(8)},0,2`,
      ]),
    },
    {
      name: "resource-levelling",
      parsed: csv([
        "ID,Name,WBS,Start,Finish,%,Predecessors",
        `1,Pour slab L1,1,${iso(0)},${iso(4)},0,`,
        `2,Pour slab L2,2,${iso(0)},${iso(4)},0,`,
        `3,Strip forms L2,3,${iso(7)},${iso(8)},0,2`,
        `4,Fit-out,4,${iso(7)},${iso(32)},0,1`,
      ]),
    },
    {
      name: "overtime-recover",
      parsed: csv([
        "ID,Name,WBS,Start,Finish,%,Predecessors",
        `1,Frame,1,${iso(0)},${iso(11)},0,`,
        `2,Fit out,2,${iso(14)},${iso(18)},0,1`,
      ]),
    },
    {
      name: "task-split",
      parsed: csv([
        "ID,Name,WBS,Start,Finish,%,Predecessors,Constraint,Constraint Date",
        `1,Fit,1,${iso(0)},${iso(4)},0,,,`,
        `2,Frame,2,${iso(0)},${iso(9)},0,,,`,
        `3,Slab,3,${iso(2)},${iso(3)},0,,MSO,${iso(2)}`,
      ]),
    },
    {
      name: "working-times",
      parsed: csv(["ID,Name,WBS,Start,Finish,%,Predecessors", `1,Pour,1,${iso(0)},${iso(4)},0,`]),
    },
    {
      name: "tt-programme",
      parsed: parseCsvSchedule(
        fs.readFileSync(path.join(process.cwd(), "fixtures/schedule/csv/tt-programme.csv"), "utf8")
      ),
    },
  ];
}

/** The demo seed's project (lib/demo/seed.ts): six phases in a chain. */
function demoSeed(): CanonicalSchedule {
  const defs = [
    ["Mobilisation", "2026-01-06", "2026-01-10", 100],
    ["Strip-out", "2026-01-11", "2026-01-24", 40],
    ["Structural works", "2026-01-25", "2026-02-20", 0],
    ["MEP first fix", "2026-02-21", "2026-03-10", 0],
    ["Finishes", "2026-03-11", "2026-04-10", 0],
    ["Handover", "2026-04-11", "2026-04-30", 0],
  ] as const;
  return {
    format: "csv",
    name: "Demo",
    minutesPerDay: 480,
    projectCalendarUid: null,
    tasks: defs.map(([name, start, finish, percent], i) => ({
      uid: i + 1,
      id: i + 1,
      name,
      notes: "",
      wbs: String(i + 1),
      outlineLevel: 1,
      start,
      finish,
      percent,
      priority: "medium",
      milestone: false,
      summary: false,
      calendarUid: null,
      predecessors: i > 0 ? [{ uid: i, type: "FS", lagDays: 0 }] : [],
      baselineStart: null,
      baselineFinish: null,
      constraintType: null,
      constraintDate: null,
      cost: null,
      customFields: {},
    })),
    calendars: [],
    resources: [],
    assignments: [],
    mapping: [],
    unsupported: [],
    recomputed: [],
    warnings: [],
  } as CanonicalSchedule;
}

const MSP_CONSTRAINT = ["ASAP", "ALAP", "MSO", "MFO", "SNET", "SNLT", "FNET", "FNLT"];

type Project = {
  name: string;
  hpd: number;
  status: string;
  projectCal: TimedWorkCalendar | null;
  calOf: (id: string) => TimedWorkCalendar | null;
  ownCal: (id: string) => boolean;
  tasks: {
    id: string;
    title: string;
    parent_id: string | null;
    start: string | null;
    finish: string | null;
    milestone: boolean;
    summary: boolean;
    links: CpmLink[];
    constraint_type: string | null;
    constraint_date: string | null;
    deadline: string | null;
    progress: number;
    status: string;
    actual_start: string | null;
    baseline_start: string | null;
    baseline_due: string | null;
  }[];
  resources: (CostResource & { name: string; max_units: number | null; calendar_id: string | null })[];
  assignments: (CostAssignment & { id: string })[];
};

function project(name: string, parsed: CanonicalSchedule): Project {
  const hpd = parsed.minutesPerDay / 60;
  const cals = new Map<number, TimedWorkCalendar>(
    parsed.calendars.map((c) => [
      c.uid,
      toTimedWorkCalendar({
        weekdays: c.weekdays.map((working, day) => ({ day, working })),
        exceptions: c.exceptions,
        hours_per_day: c.hoursPerDay,
        working_times: c.workingTimes ?? null,
      }),
    ])
  );
  const projectCal =
    (parsed.projectCalendarUid != null ? cals.get(parsed.projectCalendarUid) : undefined) ??
    cals.values().next().value ??
    null;
  const byUid = new Map(parsed.tasks.map((t) => [String(t.uid), t]));
  const calOf = (id: string) => {
    const uid = byUid.get(id)?.calendarUid;
    return (uid != null ? cals.get(uid) : undefined) ?? projectCal;
  };
  const ownCal = (id: string) => {
    const uid = byUid.get(id)?.calendarUid;
    return uid != null && cals.has(uid);
  };

  // Parents from outline levels, as the import does.
  const stack: { level: number; id: string }[] = [];
  const tasks: Project["tasks"] = [];
  for (const t of parsed.tasks) {
    while (stack.length && stack[stack.length - 1]!.level >= t.outlineLevel) stack.pop();
    const parent = stack[stack.length - 1]?.id ?? null;
    stack.push({ level: t.outlineLevel, id: String(t.uid) });
    const percent = t.percent ?? 0;
    tasks.push({
      id: String(t.uid),
      title: t.name,
      parent_id: parent,
      start: t.start,
      finish: t.finish,
      milestone: t.milestone,
      summary: t.summary,
      links: t.predecessors.map((p) => ({ id: String(p.uid), type: p.type, lag: p.lagDays })),
      constraint_type: t.constraintType != null ? (MSP_CONSTRAINT[t.constraintType] ?? null) : null,
      constraint_date: t.constraintDate,
      deadline: t.deadline ?? null,
      progress: percent,
      status: percent >= 100 ? "done" : percent > 0 ? "in_progress" : "todo",
      actual_start: t.actualStart ?? null,
      baseline_start: t.baselineStart,
      baseline_due: t.baselineFinish,
    });
  }
  const parents = new Set(tasks.map((t) => t.parent_id).filter(Boolean));
  const leaves = tasks.filter((t) => !parents.has(t.id) && !t.summary && t.start);

  let resources: Project["resources"] = parsed.resources.map((r) => ({
    id: String(r.uid),
    name: r.name,
    type: r.type,
    standard_rate: r.standardRate ?? 10,
    overtime_rate: r.overtimeRate ?? null,
    cost_per_use: r.costPerUse ?? null,
    max_units: r.maxUnits,
    calendar_id: r.calendarUid != null && cals.has(r.calendarUid) ? String(r.calendarUid) : null,
  }));
  let assignments: Project["assignments"] = parsed.assignments
    .filter((a) => byUid.has(String(a.taskUid)))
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
  if (!assignments.length) {
    resources = [
      { id: "crew", name: "Crew", type: "work", standard_rate: 100, max_units: 1, calendar_id: null },
      { id: "fitter", name: "Fitter", type: "work", standard_rate: 80, max_units: 1, calendar_id: null },
    ];
    assignments = leaves.flatMap((t, i) => [
      { id: `c${i}`, task_id: t.id, resource_id: "crew", units: 1, work_hours: null },
      ...(i % 2 === 0
        ? [{ id: `f${i}`, task_id: t.id, resource_id: "fitter", units: 0.5, work_hours: null, contour: i % 4 ? "bell" : null }]
        : []),
    ]);
  }
  const resCal = (id: string | null) => (id ? (cals.get(Number(id)) ?? null) : null);
  for (const r of resources) (r as { calendar?: WorkCalendar | null }).calendar = resCal(r.calendar_id);
  return { name, hpd, status: STATUS, projectCal, calOf, ownCal, tasks, resources, assignments };
}

function engines(p: Project) {
  const dated = p.tasks.filter((t) => t.start);
  const parents = new Set(p.tasks.map((t) => t.parent_id).filter(Boolean));
  const leaves = dated.filter((t) => !parents.has(t.id) && !t.summary);
  const origin = dated.map((t) => t.start!).sort()[0] ?? MON;
  const resCal = (id: string) =>
    (p.resources.find((r) => r.id === id) as { calendar?: WorkCalendar | null } | undefined)?.calendar ?? null;

  // --- cpm.ts
  const cpm = computeCpm(
    dated.map((t) => {
      const cal = p.calOf(t.id);
      return {
        id: t.id,
        duration_days: cpmDurationDays(t.start, t.finish, cal),
        milestone: t.milestone,
        links: t.links,
        constraint: {
          type: t.constraint_type,
          offset: cpmConstraintOffset(origin, t.constraint_type, t.constraint_date, cal),
        },
        deadline: cpmDeadlineOffset(origin, t.deadline, cal),
      };
    })
  );

  // --- auto-schedule.ts
  const autoTasks: AutoTask[] = p.tasks.map((t) => ({
    id: t.id,
    title: t.title,
    parent_id: t.parent_id,
    start: t.start,
    finish: t.finish,
    calendar: p.calOf(t.id),
    links: t.links,
    constraint_type: t.constraint_type,
    constraint_date: t.constraint_date,
    deadline: t.deadline,
    milestone: t.milestone,
    status: t.status,
    progress: t.progress,
    actual_start: t.actual_start,
  }));
  const auto = autoSchedule({
    tasks: autoTasks,
    projectStart: origin,
    projectCalendar: p.projectCal,
    statusDate: p.status,
    // 1.24.1 always moved work left to the status date; Update Project asks for that since 1.51.
    resumeRemaining: true,
    asAuto: new Set(autoTasks.map((t) => t.id)),
  });
  const warnings = linkWarnings({ tasks: autoTasks, projectStart: origin, statusDate: p.status });

  // --- timephased.ts
  const taskOf = new Map(p.tasks.map((t) => [t.id, t]));
  const spreads = p.assignments.map((a) => {
    const t = taskOf.get(a.task_id)!;
    return {
      id: a.id,
      ...spreadAssignment(
        a,
        { start: t.start, finish: t.finish },
        { task: p.calOf(t.id), taskOwn: p.ownCal(t.id), resource: resCal(a.resource_id), hoursPerDay: p.hpd }
      ),
    };
  });

  // --- effort.ts
  const effort = leaves.map((t) => {
    const cal = p.calOf(t.id);
    const days = workingDurationDays(t.start, t.finish, cal);
    const mine = p.assignments.filter((a) => a.task_id === t.id && p.resources.find((r) => r.id === a.resource_id)?.type === "work");
    const clock = effortClock(t.start, cal);
    let state = seedEffortState({
      type: "fixed_units",
      durationDays: days,
      hoursPerDay: p.hpd,
      assignments: mine.map((a) => ({
        resource_id: a.resource_id,
        units: a.units,
        work_hours: a.work_hours ?? null,
        contour: a.contour ?? null,
        overtime_hours: a.overtime_hours ?? null,
      })),
      ...(clock ? { clock } : {}),
    } as Parameters<typeof seedEffortState>[0]);
    const trail = [JSON.stringify(state)];
    const edits: EffortEdit[] = [
      { kind: "duration", durationDays: days + 2 },
      { kind: "type", type: "fixed_work" },
      { kind: "totalWork", workHours: days * p.hpd * 1.5 },
      { kind: "type", type: "fixed_duration" },
      { kind: "duration", durationDays: Math.max(1, days - 1) },
    ];
    for (const e of edits) {
      state = applyEffortEdit(state, e);
      trail.push(JSON.stringify(state));
    }
    return {
      id: t.id,
      days,
      finish: finishFromDuration(t.start!, days, cal),
      plus3: finishFromDuration(t.start!, days + 3, cal),
      trail,
    };
  });

  // --- cost-loading.ts
  const cost = costLoad({
    tasks: dated.map((t) => ({ id: t.id, start_date: t.start, end_date: t.finish })),
    resources: p.resources,
    assignments: p.assignments,
    calendarFor: (t) => ({ calendar: p.calOf(t.id), hoursPerDay: p.hpd, own: p.ownCal(t.id) }),
    resourceCalendar: (r) => resCal(r.id),
    today: p.status,
  });

  // --- overallocation.ts
  const over = resourceOverallocation({
    tasks: dated.map((t) => ({
      id: t.id,
      start_date: t.start,
      end_date: t.finish,
      calendar_id: p.ownCal(t.id) ? `cal:${t.id}` : null,
    })),
    resources: p.resources.map((r) => ({
      ...r,
      calendar_id: r.calendar_id ? `res:${r.id}` : null,
      max_overtime_week: null,
    })),
    assignments: p.assignments as OverallocAssignment[],
    calendars: {
      byId: (id) =>
        id?.startsWith("cal:") ? p.calOf(id.slice(4)) : id?.startsWith("res:") ? resCal(id.slice(4)) : null,
      projectDefault: () => p.projectCal,
      hoursPerDay: () => p.hpd,
    },
  });

  // --- leveling.ts
  const levelTasks = p.tasks.map((t) => ({
    id: t.id,
    title: t.title,
    start: t.start,
    finish: t.finish,
    parent_id: t.parent_id,
    calendar: p.calOf(t.id),
    ownCalendar: p.ownCal(t.id),
    hoursPerDay: p.hpd,
    links: t.links,
    constraint_type: t.constraint_type,
    constraint_date: t.constraint_date,
    status: t.status,
    progress: t.progress,
    actual_start: t.actual_start,
    milestone: t.milestone,
    deadline: t.deadline,
  }));
  const levelRes = p.resources.map((r) => ({
    id: r.id,
    name: r.name,
    type: r.type,
    max_units: r.max_units,
    calendar: resCal(r.id),
  }));
  const level = ["allow_finish", "within_float"].map((mode, i) => {
    const out = levelResources({
      tasks: levelTasks,
      resources: levelRes,
      assignments: p.assignments,
      projectCalendar: p.projectCal,
      options: { mode: mode as "allow_finish", split: i === 1, statusDate: p.status },
    });
    return { moves: out.moves, conflicts: out.conflicts, finish: (out as { finish?: unknown }).finish ?? null };
  });

  // --- progress.ts
  const asTasks = p.tasks.map(
    (t) =>
      ({
        id: t.id,
        title: t.title,
        parent_id: t.parent_id,
        start_date: t.start,
        end_date: t.finish,
        baseline_start: t.baseline_start,
        baseline_due: t.baseline_due,
        progress: t.progress,
        status: t.status,
        deleted_at: null,
        milestone: t.milestone,
        dependencies: t.links.map((l) => ({ depends_on_task_id: l.id, type: l.type, lag_days: l.lag })),
      }) as unknown as Task
  );
  const days = [origin, p.status, iso(20, origin), iso(60, origin)];
  const progress = {
    pct: weightedPctComplete(asTasks),
    planned: days.map((d) => plannedPctAt(asTasks, isoDay(d))),
    curve: sCurve(asTasks, { asOf: p.status, maxPoints: 12 }),
    variance: scheduleVariance(asTasks, { asOf: p.status }),
    critical: (() => {
      const run = scheduleCpmInput(asTasks, {
        calendarFor: (_id, t) => p.calOf(t.id),
        hoursPerDayFor: () => p.hpd,
        lagHoursPerDay: p.hpd,
      });
      return computeCpm(run.tasks, run)
        .filter((r) => r.critical)
        .map((r) => r.id)
        .sort();
    })(),
    overdue: overdueTasks(asTasks, p.status).map((t) => t.id),
  };

  // --- recover-finish.ts
  const recover = planRecovery({
    tasks: levelTasks,
    resources: p.resources.map((r) => ({ ...r, calendar: resCal(r.id) })),
    assignments: p.assignments,
    options: { days: 3, statusDate: p.status },
  });

  // --- recurrence.ts
  const patterns: RecurrencePattern[] = [
    { frequency: "daily", interval: 2, workdaysOnly: true, start: origin, end: { kind: "count", count: 8 }, durationDays: 1, nonWorking: "next" },
    { frequency: "weekly", interval: 1, weekdays: [1, 4], start: origin, end: { kind: "until", date: iso(45, origin) }, durationDays: 2, nonWorking: "skip" },
    { frequency: "monthly", interval: 1, monthly: { mode: "nth", nth: -1, weekday: 5 }, start: origin, end: { kind: "count", count: 4 }, durationDays: 3, nonWorking: "next" },
  ] as RecurrencePattern[];
  const recurrence = patterns.map((pat) => generateOccurrences(pat, p.projectCal));

  // --- segments.ts
  const works = segmentDayTest(p.projectCal);
  const segments = leaves
    .filter((t) => t.finish && countWorkingDays(t.start!, t.finish, p.projectCal) >= 3)
    .slice(0, 6)
    .map((t) => {
      const pause = addPause({ start: t.start, finish: t.finish }, null, { from: iso(1, t.start!), days: 2 }, works);
      const pieces = "error" in pause ? null : pause.segments;
      return {
        id: t.id,
        pause,
        remaining: rescheduleRemaining({ start: t.start, finish: t.finish, segments: pieces, progress: 30, statusDate: iso(2, t.start!) }, works),
        fit: pieces
          ? fitSegmentsToDates(pieces, { start: t.start, finish: t.finish }, { start: iso(3, t.start!), finish: iso(3, t.finish!) }, works)
          : null,
      };
    });

  return { cpm, auto, warnings, spreads, effort, cost, over, level, progress, recover, recurrence, segments };
}

function allProjects(): Project[] {
  const files = [
    { name: "sample", xml: sampleMspXml("QA") },
    {
      name: "mpxj-2019-mspdi",
      xml: fs.readFileSync(path.join(process.cwd(), "fixtures/schedule/mpxj/task-links-project2019-mspdi.xml"), "utf8"),
    },
  ];
  return [
    project("demo-seed", demoSeed()),
    ...e2eProgrammes().map((x) => project(x.name, x.parsed)),
    ...files.map((f) => project(f.name, parseMspProject(f.xml))),
  ];
}

const FIXTURE = "./__fixtures__/day-only.json";

describe("whole-day tasks are unchanged by release I", () => {
  it("gives the answers 1.24.1 gave", async () => {
    const got = Object.fromEntries(allProjects().map((p) => [p.name, engines(p)]));
    await expect(`${JSON.stringify(got, null, 1)}\n`).toMatchFileSnapshot(FIXTURE);
  });
});
