import { dayIso, isoDay } from "@/lib/schedule/progress";
import {
  addDays,
  projectedCompletedAtWeeks,
  type Rng,
} from "@/modules/insights/monte-carlo";
import {
  daysBetween,
  eventDay,
  weekStartMonday,
} from "@/modules/insights/dates";
import {
  isCompletionEvent,
  totalScopedTasks,
} from "@/modules/insights/throughput";
import type {
  BurnupPoint,
  StatusEventLike,
  TaskLike,
  WeeklyThroughput,
} from "@/modules/insights/types";

/**
 * Scope vs completed (task count) over time from status history.
 * Scope steps up when a task first appears in events (or is present today);
 * completed is cumulative transitions into `done`.
 */
export function buildBurnupSeries(input: {
  events: StatusEventLike[];
  tasks: TaskLike[];
  asOf: string;
  /** Extend forward with optional P50/P85 dashed overlays. */
  forecastWeeks?: number;
  weekly?: WeeklyThroughput[];
  rng?: Rng;
}): BurnupPoint[] {
  const asOf = input.asOf.slice(0, 10);
  const scopeNow = totalScopedTasks(input.tasks);
  const firstSeen = new Map<string, string>();
  for (const e of input.events) {
    const day = eventDay(e.changed_at);
    const prev = firstSeen.get(e.task_id);
    if (!prev || day < prev) firstSeen.set(e.task_id, day);
  }
  // Tasks with no events still count in today's scope.
  for (const t of input.tasks) {
    if (t.deleted_at) continue;
    if (!firstSeen.has(t.id)) firstSeen.set(t.id, asOf);
  }

  const completions = input.events
    .filter(isCompletionEvent)
    .map((e) => eventDay(e.changed_at))
    .sort();

  let start = asOf;
  for (const d of firstSeen.values()) if (d < start) start = d;
  for (const d of completions) if (d < start) start = d;

  // Cap history length for chart readability (~26 weeks).
  const minStart = dayIso(isoDay(asOf) - 26 * 7);
  if (start < minStart) start = minStart;

  const historyDays = daysBetween(start, asOf);
  const points: BurnupPoint[] = [];

  let doneIdx = 0;
  let completed = 0;
  const birthDays = [...firstSeen.values()].sort();
  let birthIdx = 0;
  let scope = 0;

  for (const day of historyDays) {
    while (birthIdx < birthDays.length && birthDays[birthIdx]! <= day) {
      scope += 1;
      birthIdx += 1;
    }
    while (doneIdx < completions.length && completions[doneIdx]! <= day) {
      completed += 1;
      doneIdx += 1;
    }
    // Never show scope below current live count on the final day.
    const scopeVal = day === asOf ? Math.max(scope, scopeNow) : scope;
    points.push({ date: day, scope: scopeVal, completed });
  }

  if (!points.length) {
    points.push({ date: asOf, scope: scopeNow, completed: 0 });
  }

  const forecastWeeks = input.forecastWeeks ?? 0;
  const weekly = input.weekly;
  if (forecastWeeks > 0 && weekly && weekly.length) {
    const last = points[points.length - 1]!;
    const rng = input.rng;
    for (let w = 1; w <= forecastWeeks; w++) {
      const date = addDays(weekStartMonday(asOf), w * 7 - 1);
      const p50 = projectedCompletedAtWeeks(
        weekly,
        last.completed,
        w,
        "p50",
        1500,
        rng
      );
      const p85 = projectedCompletedAtWeeks(
        weekly,
        last.completed,
        w,
        "p85",
        1500,
        rng
      );
      points.push({
        date,
        scope: last.scope,
        completed: last.completed,
        p50: Math.min(last.scope, p50),
        p85: Math.min(last.scope, p85),
      });
    }
  }

  return points;
}
