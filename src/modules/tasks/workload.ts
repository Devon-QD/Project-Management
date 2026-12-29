/**
 * People × period workload (assignee hours), distinct from MSP resource
 * overallocation (`lib/schedule/overallocation` / max_units).
 *
 * Load policy (hours only — no story points):
 * 1. Prefer `task.estimate_hours` when set and > 0.
 * 2. Else fallback: working days in [start, end] × calendar `hours_per_day`
 *    (default 8). Undated tasks contribute 0. A calendar with working times
 *    (release H) counts each day's own hours, and a part-day task (1.25)
 *    only the hours after its start time and before its finish time.
 * Hours are spread evenly across the task’s working days (by each day's
 * hours when those differ), then summed into each period column that
 * overlaps those days.
 *
 * Capacity: `users.weekly_capacity_hours` (default 40). Period capacity =
 * (weekly / 5) × working days in the period (Mon–Fri baseline).
 */

import { formatDayMonth } from "@/lib/format";
import { addDaysIso } from "@/lib/schedule/cpm";
import { partDayShares } from "@/lib/schedule/timephased";
import { calendarHoursOn } from "@/lib/schedule/working-time";
import { isWorkingDay, type WorkCalendar } from "@/lib/working-days";

export const DEFAULT_WEEKLY_CAPACITY_HOURS = 40;
export const DEFAULT_HOURS_PER_DAY = 8;
/** Assumed working days per week when scaling weekly capacity into a period. */
export const CAPACITY_DAYS_PER_WEEK = 5;

export const WORKLOAD_BANDS = {
  under: 70,
  ok: 100,
} as const;

export type WorkloadGrain = "week" | "month" | "quarter";

export type WorkloadBand = "under" | "ok" | "over" | "empty" | "uncapped";

export type WorkloadPeriod = {
  id: string;
  label: string;
  start: string;
  end: string;
};

export type WorkloadTaskInput = {
  id: string;
  title: string;
  assignee_id: string | null;
  assignee_name?: string | null;
  start_date: string | null;
  end_date: string | null;
  estimate_hours?: number | null;
  /** Part-day dates (1.25): start and finish times; null = whole days. */
  start_time?: string | null;
  end_time?: string | null;
  status?: string | null;
  /** Inactive (1.45): no load, as N/A. */
  inactive?: boolean | null;
  calendar_id?: string | null;
  wbs_code?: string | null;
  at_risk?: boolean | null;
};

export type WorkloadPersonInput = {
  id: string;
  name: string;
  weekly_capacity_hours?: number | null;
};

export type WorkloadDaySlice = {
  date: string;
  hours: number;
};

export type WorkloadTaskContribution = {
  taskId: string;
  title: string;
  hours: number;
  wbs_code?: string | null;
  at_risk?: boolean | null;
};

export type WorkloadCell = {
  personId: string;
  periodId: string;
  loadHours: number;
  capacityHours: number | null;
  /** load / capacity × 100; null when uncapped (Unassigned). */
  pct: number | null;
  band: WorkloadBand;
  tasks: WorkloadTaskContribution[];
};

export type WorkloadMatrix = {
  periods: WorkloadPeriod[];
  people: WorkloadPersonInput[];
  cells: WorkloadCell[];
  /** personId → periodId → cell */
  byKey: Map<string, WorkloadCell>;
};

const SKIP_STATUS = new Set(["cancelled", "na"]);

export function resolveWeeklyCapacity(
  hours: number | null | undefined
): number {
  if (hours == null || !Number.isFinite(hours) || hours < 0) {
    return DEFAULT_WEEKLY_CAPACITY_HOURS;
  }
  return hours;
}

export function resolveHoursPerDay(
  hours: number | null | undefined
): number {
  if (hours == null || !Number.isFinite(hours) || hours <= 0) {
    return DEFAULT_HOURS_PER_DAY;
  }
  return hours;
}

/** Inclusive working-day dates for a task span (calendar-aware). */
export function listTaskWorkingDays(
  start: string | null | undefined,
  end: string | null | undefined,
  calendar?: WorkCalendar | null
): string[] {
  if (!start) return [];
  const from = start.slice(0, 10);
  const to = (end ?? start).slice(0, 10);
  if (to < from) return [];
  const out: string[] = [];
  let cur = from;
  while (cur <= to) {
    if (isWorkingDay(cur, calendar)) out.push(cur);
    cur = addDaysIso(cur, 1);
  }
  return out;
}

/**
 * Hours the task works on each of its working days, or null when every day
 * is a standard day of hours per day (no working times, no part days).
 */
function taskDayHours(
  task: Pick<WorkloadTaskInput, "start_date" | "end_date" | "start_time" | "end_time">,
  days: readonly string[],
  hoursPerDay: number,
  calendar?: WorkCalendar | null
): number[] | null {
  const hoursOn = calendarHoursOn(calendar);
  const shares = task.start_date
    ? partDayShares(
        { start: task.start_date, finish: task.end_date, start_time: task.start_time, end_time: task.end_time },
        calendar ?? null,
        hoursPerDay
      )
    : null;
  if (!hoursOn && !shares) return null;
  const hpd = resolveHoursPerDay(hoursPerDay);
  return days.map((d) => (hoursOn ? hoursOn(d) : hpd) * (shares?.get(d) ?? 1));
}

/**
 * Total effort hours for a task.
 * Uses estimate_hours when present; else duration working days × hours_per_day
 * (each day's own hours with working times or part days).
 */
export function taskEffortHours(
  task: Pick<
    WorkloadTaskInput,
    "estimate_hours" | "start_date" | "end_date" | "start_time" | "end_time"
  >,
  hoursPerDay: number,
  calendar?: WorkCalendar | null
): { hours: number; source: "estimate" | "duration_fallback" | "none" } {
  const days = listTaskWorkingDays(task.start_date, task.end_date, calendar);
  if (days.length === 0) return { hours: 0, source: "none" };
  const est = task.estimate_hours;
  if (est != null && Number.isFinite(est) && est > 0) {
    return { hours: est, source: "estimate" };
  }
  const own = taskDayHours(task, days, hoursPerDay, calendar);
  return {
    hours: own ? own.reduce((n, h) => n + h, 0) : days.length * resolveHoursPerDay(hoursPerDay),
    source: "duration_fallback",
  };
}

/** Even spread of effort across each working day the task occupies. */
export function taskDailyLoad(
  task: WorkloadTaskInput,
  hoursPerDay: number,
  calendar?: WorkCalendar | null
): WorkloadDaySlice[] {
  if ((task.status && SKIP_STATUS.has(task.status)) || task.inactive === true) return [];
  const days = listTaskWorkingDays(task.start_date, task.end_date, calendar);
  if (days.length === 0) return [];
  const { hours } = taskEffortHours(task, hoursPerDay, calendar);
  if (hours <= 0) return [];
  const own = taskDayHours(task, days, hoursPerDay, calendar);
  const sum = own ? own.reduce((n, h) => n + h, 0) : 0;
  if (own && sum > 0) return days.map((date, i) => ({ date, hours: (hours * own[i]!) / sum }));
  const per = hours / days.length;
  return days.map((date) => ({ date, hours: per }));
}

export function loadBand(
  loadHours: number,
  capacityHours: number | null
): WorkloadBand {
  if (capacityHours == null) {
    return loadHours > 0 ? "uncapped" : "empty";
  }
  if (capacityHours <= 0) {
    return loadHours > 0 ? "over" : "empty";
  }
  if (loadHours <= 0) return "empty";
  const pct = (loadHours / capacityHours) * 100;
  if (pct < WORKLOAD_BANDS.under) return "under";
  if (pct <= WORKLOAD_BANDS.ok) return "ok";
  return "over";
}

export function periodCapacityHours(
  weeklyCapacity: number,
  period: WorkloadPeriod,
  calendar?: WorkCalendar | null
): number {
  const days = listTaskWorkingDays(period.start, period.end, calendar);
  return (resolveWeeklyCapacity(weeklyCapacity) / CAPACITY_DAYS_PER_WEEK) * days.length;
}

function pad2(n: number) {
  return n < 10 ? `0${n}` : String(n);
}

/** Monday (UTC) of the ISO week containing `iso`. */
export function startOfIsoWeek(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  const day = d.getUTCDay(); // 0 Sun … 6 Sat
  const delta = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function endOfIsoWeek(monday: string): string {
  return addDaysIso(monday, 6);
}

function isoWeekId(monday: string): { id: string; label: string } {
  const d = new Date(`${monday}T12:00:00Z`);
  // ISO week: Thursday of this week determines year
  const thu = new Date(d);
  thu.setUTCDate(thu.getUTCDate() + 3);
  const yearStart = new Date(Date.UTC(thu.getUTCFullYear(), 0, 1));
  const week = Math.ceil(
    ((thu.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7
  );
  const y = thu.getUTCFullYear();
  return {
    id: `${y}-W${pad2(week)}`,
    label: `W${week} · ${formatDayMonth(monday, false)}`,
  };
}

function monthBounds(iso: string): { start: string; end: string; id: string; label: string } {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const start = `${y}-${pad2(m)}-01`;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const end = `${y}-${pad2(m)}-${pad2(last)}`;
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  return { start, end, id: `${y}-${pad2(m)}`, label: `${months[m - 1]} ${y}` };
}

function quarterBounds(iso: string): { start: string; end: string; id: string; label: string } {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const q = Math.ceil(m / 3);
  const startM = (q - 1) * 3 + 1;
  const endM = startM + 2;
  const start = `${y}-${pad2(startM)}-01`;
  const last = new Date(Date.UTC(y, endM, 0)).getUTCDate();
  const end = `${y}-${pad2(endM)}-${pad2(last)}`;
  return { start, end, id: `${y}-Q${q}`, label: `Q${q} ${y}` };
}

export function buildWorkloadPeriods(input: {
  anchor: string;
  grain: WorkloadGrain;
  count: number;
}): WorkloadPeriod[] {
  const count = Math.max(1, Math.min(52, Math.floor(input.count)));
  const periods: WorkloadPeriod[] = [];
  if (input.grain === "week") {
    let monday = startOfIsoWeek(input.anchor);
    for (let i = 0; i < count; i++) {
      const { id, label } = isoWeekId(monday);
      periods.push({
        id,
        label,
        start: monday,
        end: endOfIsoWeek(monday),
      });
      monday = addDaysIso(monday, 7);
    }
    return periods;
  }
  if (input.grain === "month") {
    let cur = input.anchor.slice(0, 10);
    for (let i = 0; i < count; i++) {
      const b = monthBounds(cur);
      periods.push(b);
      const y = Number(b.start.slice(0, 4));
      const m = Number(b.start.slice(5, 7));
      const nextM = m === 12 ? 1 : m + 1;
      const nextY = m === 12 ? y + 1 : y;
      cur = `${nextY}-${pad2(nextM)}-01`;
    }
    return periods;
  }
  let cur = input.anchor.slice(0, 10);
  for (let i = 0; i < count; i++) {
    const b = quarterBounds(cur);
    periods.push(b);
    const y = Number(b.id.slice(0, 4));
    const q = Number(b.id.slice(6));
    const nextQ = q === 4 ? 1 : q + 1;
    const nextY = q === 4 ? y + 1 : y;
    cur = `${nextY}-${pad2((nextQ - 1) * 3 + 1)}-01`;
  }
  return periods;
}

export function shiftWorkloadAnchor(
  anchor: string,
  grain: WorkloadGrain,
  delta: number
): string {
  if (delta === 0) return anchor.slice(0, 10);
  if (grain === "week") {
    return addDaysIso(startOfIsoWeek(anchor), delta * 7);
  }
  if (grain === "month") {
    const y = Number(anchor.slice(0, 4));
    const m = Number(anchor.slice(5, 7));
    const idx = y * 12 + (m - 1) + delta;
    const ny = Math.floor(idx / 12);
    const nm = (idx % 12) + 1;
    return `${ny}-${pad2(nm)}-01`;
  }
  const y = Number(anchor.slice(0, 4));
  const m = Number(anchor.slice(5, 7));
  const q = Math.ceil(m / 3);
  const idx = y * 4 + (q - 1) + delta;
  const ny = Math.floor(idx / 4);
  const nq = (idx % 4) + 1;
  return `${ny}-${pad2((nq - 1) * 3 + 1)}-01`;
}

export const UNASSIGNED_PERSON_ID = "__unassigned__";

export function buildWorkloadPeople(
  members: { user_id: string; user_name: string }[],
  tasks: WorkloadTaskInput[],
  capacities: Map<string, number | null | undefined>
): WorkloadPersonInput[] {
  const byId = new Map<string, WorkloadPersonInput>();
  for (const m of members) {
    byId.set(m.user_id, {
      id: m.user_id,
      name: m.user_name,
      weekly_capacity_hours: capacities.get(m.user_id) ?? null,
    });
  }
  for (const t of tasks) {
    if (!t.assignee_id) continue;
    const existing = byId.get(t.assignee_id);
    if (existing) {
      if (existing.name === "Unknown" && t.assignee_name) {
        existing.name = t.assignee_name;
      }
      continue;
    }
    byId.set(t.assignee_id, {
      id: t.assignee_id,
      name: t.assignee_name || "Unknown",
      weekly_capacity_hours: capacities.get(t.assignee_id) ?? null,
    });
  }
  const people = Array.from(byId.values()).sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
  );
  people.push({
    id: UNASSIGNED_PERSON_ID,
    name: "Unassigned",
    weekly_capacity_hours: null,
  });
  return people;
}

function cellKey(personId: string, periodId: string) {
  return `${personId}::${periodId}`;
}

/**
 * Aggregate assignee load into a people × periods matrix.
 * `hoursPerDayFor` / `calendarFor` resolve per-task calendar hours.
 */
export function aggregateWorkload(input: {
  tasks: WorkloadTaskInput[];
  people: WorkloadPersonInput[];
  periods: WorkloadPeriod[];
  hoursPerDayFor?: (task: WorkloadTaskInput) => number;
  calendarFor?: (task: WorkloadTaskInput) => WorkCalendar | null;
  /** Calendar used for period capacity working-day counts (project default). */
  capacityCalendar?: WorkCalendar | null;
}): WorkloadMatrix {
  const hoursPerDayFor =
    input.hoursPerDayFor ?? (() => DEFAULT_HOURS_PER_DAY);
  const calendarFor = input.calendarFor ?? (() => null);
  const byKey = new Map<string, WorkloadCell>();

  for (const person of input.people) {
    const capped = person.id !== UNASSIGNED_PERSON_ID;
    const weekly = resolveWeeklyCapacity(person.weekly_capacity_hours);
    for (const period of input.periods) {
      const capacity = capped
        ? periodCapacityHours(weekly, period, input.capacityCalendar)
        : null;
      byKey.set(cellKey(person.id, period.id), {
        personId: person.id,
        periodId: period.id,
        loadHours: 0,
        capacityHours: capacity,
        pct: null,
        band: "empty",
        tasks: [],
      });
    }
  }

  const periodById = new Map(input.periods.map((p) => [p.id, p]));

  for (const task of input.tasks) {
    const slices = taskDailyLoad(
      task,
      hoursPerDayFor(task),
      calendarFor(task)
    );
    if (slices.length === 0) continue;
    const personId = task.assignee_id ?? UNASSIGNED_PERSON_ID;
    const hoursByPeriod = new Map<string, number>();
    for (const slice of slices) {
      for (const period of input.periods) {
        if (slice.date < period.start || slice.date > period.end) continue;
        hoursByPeriod.set(
          period.id,
          (hoursByPeriod.get(period.id) ?? 0) + slice.hours
        );
      }
    }
    for (const [periodId, hours] of hoursByPeriod) {
      if (!periodById.has(periodId)) continue;
      const cell = byKey.get(cellKey(personId, periodId));
      if (!cell) continue;
      cell.loadHours += hours;
      cell.tasks.push({
        taskId: task.id,
        title: task.title,
        hours,
        wbs_code: task.wbs_code,
        at_risk: task.at_risk,
      });
    }
  }

  const cells: WorkloadCell[] = [];
  for (const cell of byKey.values()) {
    cell.loadHours = Math.round(cell.loadHours * 100) / 100;
    for (const t of cell.tasks) {
      t.hours = Math.round(t.hours * 100) / 100;
    }
    cell.tasks.sort((a, b) => b.hours - a.hours || a.title.localeCompare(b.title));
    if (cell.capacityHours != null && cell.capacityHours > 0) {
      cell.pct = Math.round((cell.loadHours / cell.capacityHours) * 1000) / 10;
    } else if (cell.capacityHours == null) {
      cell.pct = null;
    } else {
      cell.pct = cell.loadHours > 0 ? 100 : 0;
    }
    cell.band = loadBand(cell.loadHours, cell.capacityHours);
    cells.push(cell);
  }

  return {
    periods: input.periods,
    people: input.people,
    cells,
    byKey,
  };
}

export function getWorkloadCell(
  matrix: WorkloadMatrix,
  personId: string,
  periodId: string
): WorkloadCell | undefined {
  return matrix.byKey.get(cellKey(personId, periodId));
}
