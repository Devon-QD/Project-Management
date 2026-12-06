/**
 * Cost loading: what the schedule costs, day by day.
 *
 * Pure (no I/O, no stores). The budget page, earned value, the cash-flow
 * curve and the Microsoft Project export all read it, so the same numbers
 * show up everywhere.
 *
 * ## The rules
 *
 * - **People and crews** (work resources): the hours on each day come from
 *   the timephased engine (`spreadAssignment` in lib/schedule/timephased.ts:
 *   calendars, contour, typed days), and each day costs hours that day ×
 *   the rate in force that day. Planned overtime hours cost the overtime
 *   rate in force, or 1.5 × the standard rate when there is none (the
 *   timesheet multiplier).
 * - **Materials**: units (the quantity) × the rate per unit, spread evenly over
 *   the task's working days, each day at the rate in force that day.
 * - **Cost resources** (fees, permits): their cost per use, plus units × rate
 *   when they carry a rate (imported files sometimes do).
 * - **Cost per use** is charged once per assignment, on its first day.
 * - **The task's own cost** (`tasks.cost_amount`, entered by hand or
 *   imported) counts only when its resources give it no cost, so imported
 *   totals are never counted twice. Summary tasks' own figures are roll-ups
 *   and are skipped.
 * - **Rate tables**: a rate applies from its date until the next one; the
 *   first row applies from the start. A resource with no rate rows uses its
 *   standard rate throughout.
 *
 * Costs roll up by task, by cost code (the resource's, falling back to the
 * task's) and by week (weeks start on Monday). Tasks with no dates are in the
 * totals but cannot be placed in time; `undated` says how much that is.
 */
import { rateTableOf } from "@/lib/schedule/availability";
import type { Contour } from "@/lib/schedule/contours";
import {
  spreadAssignment,
  type AssignmentSpread,
  type DayHours,
  type SpreadSegment,
} from "@/lib/schedule/timephased";
import type { WorkCalendar } from "@/lib/working-days";

/** Planned overtime with no overtime rate costs this × the standard rate (as timesheets do). */
export const PLANNED_OVERTIME_MULTIPLIER = 1.5;

export type RateRow = {
  /** YYYY-MM-DD; null = from the start. */
  effective_from: string | null;
  standard_rate: number;
  overtime_rate?: number | null;
};

export type CostRate = RateRow & {
  resource_id: string;
  /** Project's rate table, A to E (1.40); null = A. */
  rate_table?: string | null;
};

export type CostResource = {
  id: string;
  type: "work" | "material" | "cost";
  standard_rate?: number | null;
  cost_per_use?: number | null;
  cost_code_id?: string | null;
  /** The resource's own calendar (work resources work only its days). */
  calendar_id?: string | null;
};

export type CostTask = {
  id: string;
  parent_id?: string | null;
  start_date: string | null;
  end_date: string | null;
  cost_code_id?: string | null;
  /** The task's own cost figure; used only when its resources give it no cost. */
  cost_amount?: number | null;
  /** A split task's pieces (`task_segments`): nothing is spent in its pauses. */
  segments?: readonly SpreadSegment[] | null;
  /** Part-day dates (release I): start and finish times; null = whole days. */
  start_time?: string | null;
  end_time?: string | null;
};

export type CostAssignment = {
  task_id: string;
  resource_id: string;
  /** Work: 1 = 100%. Material: the quantity. */
  units: number;
  work_hours?: number | null;
  contour?: Contour | string | null;
  /** Days a person typed (schedule_assignment_days). */
  days?: readonly DayHours[] | null;
  /** Planned overtime within the work (release D). */
  overtime_hours?: number | null;
  /** The resource's rate table to cost at, A to E (1.40); null = A. */
  rate_table?: string | null;
};

export type TaskCalendar = {
  calendar: WorkCalendar | null;
  hoursPerDay: number;
  /** True when `calendar` is the task's own, not the project's. */
  own?: boolean;
};

export type CostLoadingInput = {
  tasks: readonly CostTask[];
  resources: readonly CostResource[];
  assignments: readonly CostAssignment[];
  rates?: readonly CostRate[];
  /** The task's working calendar and hours per day. Default: Mon–Fri, 8 h. */
  calendarFor?: (task: CostTask) => TaskCalendar | null;
  /** A work resource's own calendar, if any. */
  resourceCalendar?: (resource: CostResource) => WorkCalendar | null;
  /** YYYY-MM-DD. The rate for tasks with no dates. Default: the latest rate. */
  today?: string;
};

export type AssignmentCost = {
  task_id: string;
  resource_id: string;
  cost: number;
  /** Work resources: planned hours (overtime included). */
  hours: number | null;
  /** Materials and cost resources: the quantity. */
  quantity: number | null;
  cost_code_id: string | null;
};

export type CostLoadingResult = {
  total: number;
  /** Task id → cost (its own assignments, or its own figure). */
  byTask: Record<string, number>;
  /** Cost code id → cost. Cost with no code is in `uncoded`. */
  byCostCode: Record<string, number>;
  uncoded: number;
  /** Monday of each week (YYYY-MM-DD) → cost, oldest first. */
  byWeek: { week: string; cost: number }[];
  /** Each day with cost, oldest first. */
  byDay: { date: string; cost: number }[];
  byAssignment: AssignmentCost[];
  /** Cost on tasks with no dates: in the totals, not in byDay / byWeek. */
  undated: number;
};

const money = (n: number) => Math.round(n * 100) / 100;

function positive(n: number | null | undefined): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
}

function addDays(iso: string, days: number) {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week `iso` falls in (YYYY-MM-DD). */
export function weekStart(iso: string): string {
  const day = new Date(`${iso.slice(0, 10)}T12:00:00Z`).getUTCDay();
  return addDays(iso, day === 0 ? -6 : 1 - day);
}

/**
 * The rate row in force on `day`: the latest row dated on or before it
 * (a "from the start" row counts as dated before everything). A day before
 * every dated row gets the earliest row. `day` null = the latest row.
 */
export function rateInForce<T extends RateRow>(rows: readonly T[], day: string | null): T | null {
  if (!rows.length) return null;
  const sorted = [...rows].sort((a, b) =>
    (a.effective_from ?? "").localeCompare(b.effective_from ?? "")
  );
  if (day == null) return sorted[sorted.length - 1]!;
  let hit: T | null = null;
  for (const r of sorted) {
    if (r.effective_from == null || r.effective_from.slice(0, 10) <= day) hit = r;
    else break;
  }
  return hit ?? sorted[0]!;
}

/** The standard rate in force on `day` (null = the latest row). */
export function standardRateOn(rows: readonly RateRow[], day: string | null): number {
  return positive(rateInForce(rows, day)?.standard_rate);
}

/**
 * The rate planned overtime costs on `day`: the overtime rate in force, or
 * 1.5 × the standard rate when there is none.
 */
export function overtimeRateOn(rows: readonly RateRow[], day: string | null): number {
  const row = rateInForce(rows, day);
  const ot = row?.overtime_rate;
  return ot != null && Number.isFinite(ot) && ot > 0
    ? ot
    : positive(row?.standard_rate) * PLANNED_OVERTIME_MULTIPLIER;
}

/** Cost summed by `keyOf(date)`, sorted by key. */
export function rollUp(
  byDay: readonly { date: string; cost: number }[],
  keyOf: (iso: string) => string
): { key: string; cost: number }[] {
  const out = new Map<string, number>();
  for (const d of byDay) {
    const k = keyOf(d.date);
    out.set(k, (out.get(k) ?? 0) + d.cost);
  }
  return [...out.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, cost]) => ({ key, cost: money(cost) }));
}

/** Cost planned on or before `asOf` (YYYY-MM-DD). */
export function costThrough(result: Pick<CostLoadingResult, "byDay">, asOf: string): number {
  let sum = 0;
  for (const d of result.byDay) {
    if (d.date <= asOf) sum += d.cost;
    else break;
  }
  return money(sum);
}

/**
 * How much of a material an assignment uses. Microsoft Project keeps it in
 * the assignment's Work (6 when 0.25 an hour is used over a 24-hour task) and
 * prices material by it; Units is the quantity itself only for a fixed
 * amount. Assignments made here and P6 imports store no work, so their
 * units are the quantity, as before.
 */
export function materialQuantity(a: Pick<CostAssignment, "units" | "work_hours">): number {
  return positive(a.work_hours) || positive(a.units);
}

/** Load the schedule's cost. */
/** The spreader's view of a task's dates (times only when set, so whole days read as before). */
function spanOf(task: CostTask) {
  return {
    start: task.start_date,
    finish: task.end_date,
    segments: task.segments ?? null,
    ...(task.start_time ? { start_time: task.start_time } : {}),
    ...(task.end_time ? { end_time: task.end_time } : {}),
  };
}

export function costLoad(input: CostLoadingInput): CostLoadingResult {
  const resById = new Map(input.resources.map((r) => [r.id, r]));
  const taskById = new Map(input.tasks.map((t) => [t.id, t]));
  const parents = new Set(
    input.tasks.map((t) => t.parent_id).filter((p): p is string => Boolean(p))
  );

  const ratesByRes = new Map<string, RateRow[]>();
  for (const r of input.rates ?? []) {
    if (!Number.isFinite(r.standard_rate)) continue;
    const key = `${r.resource_id}\u0000${rateTableOf(r.rate_table)}`;
    const list = ratesByRes.get(key) ?? [];
    list.push(r);
    ratesByRes.set(key, list);
  }
  /** The assignment's rate table (1.40); a table B–E with no rates uses table A. */
  const rateRows = (res: CostResource, table?: string | null): RateRow[] => {
    const t = rateTableOf(table);
    if (t !== "A") {
      const other = ratesByRes.get(`${res.id}\u0000${t}`);
      if (other?.length) return other;
    }
    const saved = ratesByRes.get(`${res.id}\u0000A`);
    if (saved?.length) return saved;
    return res.standard_rate != null && Number.isFinite(res.standard_rate)
      ? [{ effective_from: null, standard_rate: res.standard_rate }]
      : [];
  };
  const rateOn = (rows: RateRow[], day: string | null) =>
    standardRateOn(rows, day ?? input.today ?? null);
  const otRateOn = (rows: RateRow[], day: string | null) =>
    overtimeRateOn(rows, day ?? input.today ?? null);

  const calOf = (task: CostTask) => {
    const cal = input.calendarFor?.(task) ?? null;
    return { task: cal?.calendar ?? null, taskOwn: Boolean(cal?.own), hoursPerDay: cal?.hoursPerDay ?? null };
  };
  /** Even spread over the task's working days (materials, the task's own figure). */
  const evenCache = new Map<string, AssignmentSpread>();
  const spreadEven = (task: CostTask, amount: number) => {
    const key = task.id;
    let unit = evenCache.get(key);
    if (!unit) {
      unit = spreadAssignment(
        { units: 1, work_hours: 1 },
        spanOf(task),
        calOf(task)
      );
      evenCache.set(key, unit);
    }
    const n = unit.days.length;
    return {
      undated: unit.undated,
      days: unit.days.map((d) => ({ date: d.date, amount: amount / n })),
    };
  };

  const byDay = new Map<string, number>();
  const byTask = new Map<string, number>();
  const byCode = new Map<string, number>();
  let uncoded = 0;
  let undated = 0;
  let total = 0;

  const book = (taskId: string, code: string | null, cost: number, day: string | null) => {
    if (!(cost > 0)) return;
    total += cost;
    byTask.set(taskId, (byTask.get(taskId) ?? 0) + cost);
    if (code) byCode.set(code, (byCode.get(code) ?? 0) + cost);
    else uncoded += cost;
    if (day) byDay.set(day, (byDay.get(day) ?? 0) + cost);
    else undated += cost;
  };

  const byAssignment: AssignmentCost[] = [];
  const resourceCostByTask = new Map<string, number>();

  for (const a of input.assignments) {
    const task = taskById.get(a.task_id);
    const res = resById.get(a.resource_id);
    if (!task || !res) continue;
    const rows = rateRows(res, a.rate_table);
    const code = res.cost_code_id || task.cost_code_id || null;
    const isWork = res.type === "work";
    const units = positive(a.units);
    let cost = 0;
    let hours: number | null = null;
    // Per day: amount (hours or quantity) and planned overtime hours.
    // Null days = the task has no dates; `amount` is then charged undated.
    let days: { date: string; amount: number; overtime: number }[] | null;
    let amount: number;
    if (isWork) {
      const spread = spreadAssignment(
        {
          units: a.units,
          work_hours: a.work_hours,
          contour: a.contour,
          days: a.days,
          overtime_hours: a.overtime_hours,
        },
        spanOf(task),
        { ...calOf(task), resource: input.resourceCalendar?.(res) ?? null }
      );
      hours = spread.work;
      amount = spread.work;
      days = spread.undated
        ? null
        : spread.days.map((d) => ({ date: d.date, amount: d.hours, overtime: d.overtime }));
    } else {
      amount = res.type === "material" ? materialQuantity(a) : units;
      const even = spreadEven(task, amount);
      days = even.undated ? null : even.days.map((d) => ({ ...d, overtime: 0 }));
    }
    const quantity = isWork ? null : amount;

    const perUse = positive(res.cost_per_use);
    if (perUse) {
      book(task.id, code, perUse, days?.[0]?.date ?? null);
      cost += perUse;
    }
    if (!days && amount > 0 && rows.length) {
      const c = amount * rateOn(rows, null);
      book(task.id, code, c, null);
      cost += c;
    }
    if (days && rows.length) {
      for (const day of days) {
        if (day.amount > 0) {
          const c = day.amount * rateOn(rows, day.date);
          book(task.id, code, c, day.date);
          cost += c;
        }
        if (day.overtime > 0) {
          const c = day.overtime * otRateOn(rows, day.date);
          book(task.id, code, c, day.date);
          cost += c;
        }
      }
    }
    resourceCostByTask.set(task.id, (resourceCostByTask.get(task.id) ?? 0) + cost);
    byAssignment.push({
      task_id: task.id,
      resource_id: res.id,
      cost: money(cost),
      hours: hours == null ? null : money(hours),
      quantity,
      cost_code_id: code,
    });
  }

  // The task's own figure, when its resources carry no cost.
  for (const task of input.tasks) {
    const own = positive(task.cost_amount);
    if (!own || parents.has(task.id)) continue;
    if ((resourceCostByTask.get(task.id) ?? 0) > 0) continue;
    const code = task.cost_code_id || null;
    const even = spreadEven(task, own);
    if (even.undated) {
      book(task.id, code, own, null);
      continue;
    }
    for (const day of even.days) book(task.id, code, day.amount, day.date);
  }

  const days = [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, cost]) => ({ date, cost }));
  return {
    total: money(total),
    byTask: Object.fromEntries([...byTask].map(([k, v]) => [k, money(v)])),
    byCostCode: Object.fromEntries([...byCode].map(([k, v]) => [k, money(v)])),
    uncoded: money(uncoded),
    byWeek: rollUp(days, weekStart).map((w) => ({ week: w.key, cost: w.cost })),
    byDay: days.map((d) => ({ date: d.date, cost: money(d.cost) })),
    byAssignment,
    undated: money(undated),
  };
}

/** Total cost of each task and all its subtasks (summary roll-up). */
export function rollUpTaskCosts(
  tasks: readonly Pick<CostTask, "id" | "parent_id">[],
  byTask: Record<string, number>
): Record<string, number> {
  const out: Record<string, number> = {};
  const ids = new Set(tasks.map((t) => t.id));
  const parentOf = new Map(tasks.map((t) => [t.id, t.parent_id ?? null]));
  for (const t of tasks) {
    const own = byTask[t.id] ?? 0;
    if (!own) continue;
    let cur: string | null = t.id;
    for (let guard = 0; cur && ids.has(cur) && guard < 1000; guard++) {
      out[cur] = (out[cur] ?? 0) + own;
      cur = parentOf.get(cur) ?? null;
    }
  }
  for (const k of Object.keys(out)) out[k] = money(out[k]!);
  return out;
}
