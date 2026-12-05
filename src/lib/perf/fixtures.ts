/**
 * Synthetic schedules for engine benchmarks and equivalence tests.
 *
 * Deterministic (seeded xorshift32, the same generator as
 * `scripts/gen-large-mspdi.mjs`): the same spec always gives the same
 * project. Nothing here reads or writes a store or the database, so tests
 * and benchmarks never touch real project data.
 *
 * The defaults reproduce the shape of the owner's Orion programme:
 * 5,000 task records of which 5.5 % are summaries, 1.66 links per task,
 * 5 % milestones, 7 resources per 100 tasks, 1.97 assignments per task,
 * five working calendars with holidays, and 29 years of dates. Each knob
 * can be turned on its own, so the fixture matrix (`FIXTURE_MATRIX`) can
 * vary one dimension at a time: task volume, link density, timeline
 * length, assignment complexity, calendar complexity and cost complexity.
 */
import type { WorkCalendar } from "@/lib/working-days";

export type FixtureSpec = {
  /** Task records, summaries included. */
  tasks: number;
  /** Share of records that are summaries (Orion: 275 / 5,000). */
  summaryRatio?: number;
  /** Links per task record (Orion: 8,285 / 5,000). */
  linksPerTask?: number;
  /** Share of leaf tasks that are milestones (Orion: 250 / 4,725). */
  milestoneRatio?: number;
  /** Share of links that are SS / FF / SF rather than FS. */
  nonFsLinkRatio?: number;
  /** Share of links with a lag or lead. */
  lagRatio?: number;
  /** Share of leaves with a constraint other than ASAP. */
  constraintRatio?: number;
  /** Share of leaves with a deadline. */
  deadlineRatio?: number;
  /** Share of leaves under way (progress between 1 and 99). */
  underWayRatio?: number;
  /** Share of leaves that are automatically scheduled. */
  autoRatio?: number;
  /** Resources per task record (Orion: 350 / 5,000). */
  resourcesPerTask?: number;
  /** Assignments per task record (Orion: 9,850 / 5,000). */
  assignmentsPerTask?: number;
  /** Share of assignments with a non-flat contour. */
  contourRatio?: number;
  /** Share of resources that are material or cost resources. */
  nonWorkResourceRatio?: number;
  /** Working calendars (Orion: 5). */
  calendars?: number;
  /** Holidays per calendar per year. */
  holidaysPerYear?: number;
  /** Years from the first start to the last finish (Orion: about 29). */
  years?: number;
  /** Longest leaf duration in calendar days. */
  maxDurationDays?: number;
  /** Share of leaves with their own task cost; the rest cost through resources. */
  taskCostRatio?: number;
  /** Rate-table entries per work resource (cost complexity). */
  ratesPerResource?: number;
  /** Close a few links back on themselves (loop handling). */
  loops?: number;
  seed?: number;
  /** Id prefix, so several projects can share one store. */
  prefix?: string;
};

export type FixtureLink = {
  depends_on_task_id: string;
  type: "FS" | "SS" | "FF" | "SF";
  lag_days: number | null;
};

export type FixtureTask = {
  id: string;
  project_id: string;
  title: string;
  parent_id: string | null;
  wbs_code: string;
  start_date: string | null;
  end_date: string | null;
  milestone: boolean;
  calendar_id: string | null;
  constraint_type: string | null;
  constraint_date: string | null;
  deadline: string | null;
  dependencies: FixtureLink[];
  schedule_mode: "auto" | "manual" | null;
  status: "todo" | "in_progress" | "done";
  progress: number;
  actual_start: string | null;
  actual_finish: string | null;
  cost_amount: number | null;
  deleted_at: null;
};

export type FixtureCalendar = WorkCalendar & { id: string; name: string; hours_per_day: number };

export type FixtureResource = {
  id: string;
  name: string;
  type: "work" | "material" | "cost";
  max_units: number;
  calendar_id: string | null;
  user_id: string | null;
  standard_rate: number;
  overtime_rate: number;
  /** Dated rate changes (rate tables), oldest first. */
  rates: { from: string; standard_rate: number }[];
};

export type FixtureAssignment = {
  id: string;
  task_id: string;
  resource_id: string;
  units: number;
  work_hours: number | null;
  contour: string | null;
};

export type Fixture = {
  spec: Required<FixtureSpec>;
  projectId: string;
  projectStart: string;
  tasks: FixtureTask[];
  calendars: FixtureCalendar[];
  resources: FixtureResource[];
  assignments: FixtureAssignment[];
  counts: {
    tasks: number;
    summaries: number;
    leaves: number;
    milestones: number;
    links: number;
    resources: number;
    assignments: number;
    calendars: number;
    exceptions: number;
  };
};

/** Orion's shape (see the file comment). */
export const ORION_SHAPE: Omit<Required<FixtureSpec>, "tasks" | "seed" | "prefix"> = {
  summaryRatio: 275 / 5000,
  linksPerTask: 8285 / 5000,
  milestoneRatio: 250 / 4725,
  nonFsLinkRatio: 0.12,
  lagRatio: 0.15,
  constraintRatio: 0.04,
  deadlineRatio: 0.03,
  underWayRatio: 0.08,
  autoRatio: 0,
  resourcesPerTask: 350 / 5000,
  assignmentsPerTask: 9850 / 5000,
  contourRatio: 0.1,
  nonWorkResourceRatio: 0.1,
  calendars: 5,
  holidaysPerYear: 10,
  years: 29,
  maxDurationDays: 60,
  taskCostRatio: 0.2,
  ratesPerResource: 2,
  loops: 0,
};

const DAY_MS = 86_400_000;
const START_MS = Date.UTC(2027, 0, 4); // a Monday

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x100000000;
  };
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const WEEKS: { name: string; weekdays: boolean[]; hours: number }[] = [
  { name: "Standard", weekdays: [false, true, true, true, true, true, false], hours: 8 },
  { name: "Six-day crew", weekdays: [false, true, true, true, true, true, true], hours: 8 },
  { name: "Continuous", weekdays: [true, true, true, true, true, true, true], hours: 12 },
  { name: "Four tens", weekdays: [false, true, true, true, true, false, false], hours: 10 },
  { name: "Night shift", weekdays: [false, true, true, true, true, true, false], hours: 8 },
];

const VERBS = ["Excavate", "Pour", "Install", "Inspect", "Fabricate", "Commission", "Design", "Procure", "Test", "Erect"];
const THINGS = ["foundations", "slab", "ductwork", "switchgear", "steel frame", "façade panels", "pipework", "HVAC", "cable trays", "roof deck"];

/** A synthetic project. See the file comment. */
export function makeFixture(input: FixtureSpec): Fixture {
  const spec: Required<FixtureSpec> = {
    ...ORION_SHAPE,
    seed: 42,
    prefix: "p1",
    ...input,
  } as Required<FixtureSpec>;
  const rnd = rng(spec.seed);
  const pick = (n: number) => Math.floor(rnd() * n);
  const projectId = `${spec.prefix}-project`;
  const totalDays = Math.max(30, Math.round(spec.years * 365.25));

  // ---- calendars: a working week and holidays every year
  const calendars: FixtureCalendar[] = [];
  for (let c = 0; c < spec.calendars; c++) {
    const week = WEEKS[c % WEEKS.length]!;
    const exceptions: { date: string; working: boolean }[] = [];
    const years = Math.ceil(spec.years) + 1;
    for (let y = 0; y < years; y++) {
      const yearMs = Date.UTC(2027 + y, 0, 1);
      const taken = new Set<number>();
      for (let h = 0; h < spec.holidaysPerYear; h++) {
        const day = pick(365);
        if (taken.has(day)) continue;
        taken.add(day);
        exceptions.push({ date: iso(yearMs + day * DAY_MS), working: false });
      }
      // A worked Saturday now and then (an exception that adds a day).
      if (y % 3 === 0) {
        const sat = yearMs + (6 - new Date(yearMs).getUTCDay() + 7 * (1 + pick(40))) * DAY_MS;
        exceptions.push({ date: iso(sat), working: true });
      }
    }
    exceptions.sort((a, b) => a.date.localeCompare(b.date));
    calendars.push({
      id: `${spec.prefix}-cal-${c + 1}`,
      name: week.name,
      weekdays: [...week.weekdays],
      exceptions,
      hours_per_day: week.hours,
    });
  }

  // ---- outline: phases > packages > leaves, in WBS (file) order
  const summaries = Math.max(1, Math.round(spec.tasks * spec.summaryRatio));
  const leaves = Math.max(1, spec.tasks - summaries);
  const phases = Math.max(1, Math.round(Math.sqrt(summaries / 4)));
  const packages = Math.max(1, summaries - phases);
  const tasks: FixtureTask[] = [];
  const leafIds: string[] = [];
  const blank = (id: string, title: string, parent: string | null, wbs: string): FixtureTask => ({
    id,
    project_id: projectId,
    title,
    parent_id: parent,
    wbs_code: wbs,
    start_date: null,
    end_date: null,
    milestone: false,
    calendar_id: null,
    constraint_type: null,
    constraint_date: null,
    deadline: null,
    dependencies: [],
    schedule_mode: null,
    status: "todo",
    progress: 0,
    actual_start: null,
    actual_finish: null,
    cost_amount: null,
    deleted_at: null,
  });
  let leafNo = 0;
  let id = 0;
  const nextId = () => `${spec.prefix}-t${String(++id).padStart(6, "0")}`;
  for (let p = 0; p < phases; p++) {
    const phase = blank(nextId(), `Phase ${p + 1}`, null, `${p + 1}`);
    tasks.push(phase);
    const pkgsHere = Math.floor(packages / phases) + (p < packages % phases ? 1 : 0);
    for (let k = 0; k < pkgsHere; k++) {
      const pkgIndex = p * Math.ceil(packages / phases) + k;
      const pkg = blank(nextId(), `Package ${p + 1}.${k + 1}`, phase.id, `${p + 1}.${k + 1}`);
      tasks.push(pkg);
      const leavesHere = Math.floor(leaves / packages) + (pkgIndex < leaves % packages ? 1 : 0);
      for (let l = 0; l < leavesHere; l++) {
        const leaf = blank(
          nextId(),
          `${VERBS[leafNo % VERBS.length]} ${THINGS[(leafNo * 7) % THINGS.length]} ${leafNo + 1}`,
          pkg.id,
          `${p + 1}.${k + 1}.${l + 1}`
        );
        tasks.push(leaf);
        leafIds.push(leaf.id);
        leafNo += 1;
      }
    }
  }
  // Rounding can leave a few leaves over: they go under the last package.
  const leafSet = new Set(leafIds);
  const lastPkg = [...tasks].reverse().find((t) => t.parent_id && !leafSet.has(t.id)) ?? tasks[0]!;
  while (leafIds.length < leaves) {
    const leaf = blank(nextId(), `Extra work ${leafIds.length + 1}`, lastPkg.id, `${lastPkg.wbs_code}.x${leafIds.length}`);
    tasks.push(leaf);
    leafIds.push(leaf.id);
    leafSet.add(leaf.id);
  }
  const position = new Map(tasks.map((t, i) => [t.id, i]));

  // ---- leaf dates spread over the timeline, roughly in WBS order
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const leafRows = leafIds.map((lid) => byId.get(lid)!);
  leafRows.forEach((t, i) => {
    const base = Math.floor((i / leafRows.length) * (totalDays - spec.maxDurationDays));
    const jitter = pick(Math.max(1, Math.round(totalDays / Math.max(50, leafRows.length / 10))));
    const startMs = START_MS + Math.min(totalDays - 1, base + jitter) * DAY_MS;
    const milestone = rnd() < spec.milestoneRatio;
    const length = milestone ? 0 : 1 + pick(spec.maxDurationDays);
    t.start_date = iso(startMs);
    t.end_date = iso(startMs + length * DAY_MS);
    t.milestone = milestone;
    t.calendar_id = spec.calendars > 1 && rnd() < 0.4 ? calendars[pick(calendars.length)]!.id : null;
    if (rnd() < spec.constraintRatio) {
      const types = ["SNET", "FNLT", "MSO", "SNLT", "FNET", "ALAP"];
      t.constraint_type = types[pick(types.length)]!;
      t.constraint_date = t.constraint_type === "ALAP" ? null : t.start_date;
    }
    if (rnd() < spec.deadlineRatio) t.deadline = iso(startMs + (length + pick(20) - 5) * DAY_MS);
    t.schedule_mode = rnd() < spec.autoRatio ? "auto" : null;
    if (rnd() < spec.underWayRatio && !milestone) {
      t.status = "in_progress";
      t.progress = 1 + pick(98);
      t.actual_start = t.start_date;
    }
    if (rnd() < spec.taskCostRatio) t.cost_amount = 500 + pick(50_000);
  });

  // ---- links: mostly to recent leaves (local chains), some long-range,
  // some on summaries, as in a real programme
  const wanted = Math.round(spec.tasks * spec.linksPerTask);
  let links = 0;
  const has = new Set<string>();
  const summaryRows = tasks.filter((t) => !leafSet.has(t.id));
  for (let guard = 0; links < wanted && guard < wanted * 4; guard++) {
    const si = 1 + pick(leafRows.length - 1);
    const succ = leafRows[si]!;
    let pred: FixtureTask;
    const r = rnd();
    if (r < 0.8) pred = leafRows[Math.max(0, si - 1 - pick(Math.min(si, 25)))]!;
    else if (r < 0.95) pred = leafRows[pick(si)]!;
    else {
      // A summary as predecessor: one that ends before this leaf.
      const cand = summaryRows[pick(summaryRows.length)]!;
      if (cand.id === succ.parent_id) continue;
      pred = cand;
      if (position.get(pred.id)! > position.get(succ.id)!) continue;
    }
    if (pred.id === succ.id) continue;
    const key = `${pred.id}>${succ.id}`;
    if (has.has(key)) continue;
    has.add(key);
    const nonFs = rnd() < spec.nonFsLinkRatio;
    const type = nonFs ? (["SS", "FF", "SF"] as const)[pick(3)]! : "FS";
    const lag = rnd() < spec.lagRatio ? pick(11) - 3 : null;
    succ.dependencies.push({ depends_on_task_id: pred.id, type, lag_days: lag });
    links += 1;
  }
  // Optional loops: a later leaf feeding an earlier one it already follows.
  for (let k = 0; k < spec.loops && leafRows.length > 4; k++) {
    const a = leafRows[1 + pick(leafRows.length - 2)]!;
    const b = leafRows.find((t) => t.dependencies.some((d) => d.depends_on_task_id === a.id));
    if (!b) continue;
    a.dependencies.push({ depends_on_task_id: b.id, type: "FS", lag_days: null });
    links += 1;
  }

  // ---- summaries span their leaves
  for (let i = tasks.length - 1; i >= 0; i--) {
    const t = tasks[i]!;
    if (!t.parent_id) continue;
    const parent = byId.get(t.parent_id)!;
    if (t.start_date && (!parent.start_date || t.start_date < parent.start_date)) parent.start_date = t.start_date;
    if (t.end_date && (!parent.end_date || t.end_date > parent.end_date)) parent.end_date = t.end_date;
  }

  // ---- resources and assignments
  const resourceCount = Math.max(1, Math.round(spec.tasks * spec.resourcesPerTask));
  const resources: FixtureResource[] = [];
  for (let r = 0; r < resourceCount; r++) {
    const nonWork = rnd() < spec.nonWorkResourceRatio;
    const rate = 40 + pick(160);
    const rates: { from: string; standard_rate: number }[] = [];
    for (let k = 0; k < spec.ratesPerResource; k++) {
      rates.push({ from: iso(START_MS + Math.floor(((k + 1) / (spec.ratesPerResource + 1)) * totalDays) * DAY_MS), standard_rate: rate + 5 * (k + 1) });
    }
    resources.push({
      id: `${spec.prefix}-r${String(r + 1).padStart(5, "0")}`,
      name: `${nonWork ? "Material" : "Crew"} ${r + 1}`,
      type: nonWork ? (rnd() < 0.5 ? "material" : "cost") : "work",
      max_units: nonWork ? 1 : [1, 1, 1, 2, 3][pick(5)]!,
      calendar_id: !nonWork && spec.calendars > 1 && rnd() < 0.3 ? calendars[pick(calendars.length)]!.id : null,
      user_id: null,
      standard_rate: rate,
      overtime_rate: Math.round(rate * 1.5),
      rates,
    });
  }
  const assignments: FixtureAssignment[] = [];
  const wantedA = Math.round(spec.tasks * spec.assignmentsPerTask);
  const pairs = new Set<string>();
  const workLeaves = leafRows.filter((t) => !t.milestone);
  for (let guard = 0; assignments.length < wantedA && guard < wantedA * 4 && workLeaves.length; guard++) {
    // Resources work on a band of the programme, so load overlaps.
    const ti = pick(workLeaves.length);
    const task = workLeaves[ti]!;
    const band = Math.floor((ti / workLeaves.length) * resources.length);
    const ri = Math.min(resources.length - 1, Math.max(0, band + pick(21) - 10));
    const res = resources[ri]!;
    const key = `${task.id}|${res.id}`;
    if (pairs.has(key)) continue;
    pairs.add(key);
    const contoured = rnd() < spec.contourRatio;
    assignments.push({
      id: `${spec.prefix}-a${String(assignments.length + 1).padStart(6, "0")}`,
      task_id: task.id,
      resource_id: res.id,
      units: [0.5, 1, 1, 1, 2][pick(5)]!,
      work_hours: rnd() < 0.3 ? 8 * (1 + pick(80)) : null,
      contour: contoured ? ["back_loaded", "front_loaded", "bell", "turtle"][pick(4)]! : null,
    });
  }

  const milestones = leafRows.filter((t) => t.milestone).length;
  return {
    spec,
    projectId,
    projectStart: iso(START_MS),
    tasks,
    calendars,
    resources,
    assignments,
    counts: {
      tasks: tasks.length,
      summaries: tasks.length - leafRows.length,
      leaves: leafRows.length,
      milestones,
      links,
      resources: resources.length,
      assignments: assignments.length,
      calendars: calendars.length,
      exceptions: calendars.reduce((n, c) => n + c.exceptions.length, 0),
    },
  };
}

/** One row of the benchmark matrix: what it varies and the spec. */
export type MatrixRow = { family: string; label: string; spec: FixtureSpec };

const VOLUMES = [500, 688, 2500, 5000, 10_000, 25_000, 50_000];

/**
 * The Phase 13 fixture matrix. Task volume runs every size; the other
 * families hold 5,000 tasks and vary one dimension each.
 */
export const FIXTURE_MATRIX: MatrixRow[] = [
  ...VOLUMES.map((n) => ({ family: "volume", label: `${n} tasks`, spec: { tasks: n } })),
  ...[0.5, 1.66, 4].map((d) => ({ family: "links", label: `${d} links/task`, spec: { tasks: 5000, linksPerTask: d } })),
  ...[2, 10, 29, 50].map((y) => ({ family: "timeline", label: `${y} years`, spec: { tasks: 5000, years: y } })),
  ...[0.5, 1.97, 5].map((a) => ({
    family: "assignments",
    label: `${a} assignments/task`,
    spec: { tasks: 5000, assignmentsPerTask: a, contourRatio: a > 2 ? 0.4 : 0.1 },
  })),
  ...[
    { calendars: 1, holidaysPerYear: 0 },
    { calendars: 5, holidaysPerYear: 10 },
    { calendars: 5, holidaysPerYear: 60 },
  ].map((c) => ({ family: "calendars", label: `${c.calendars} cal × ${c.holidaysPerYear} hol/yr`, spec: { tasks: 5000, ...c } })),
  ...[0, 2, 12].map((r) => ({
    family: "cost",
    label: `${r} rates/resource`,
    spec: { tasks: 5000, ratesPerResource: r, taskCostRatio: r ? 0.5 : 0 },
  })),
];
