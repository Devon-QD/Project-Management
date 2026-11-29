import { isExcludedFromScheduleWeight } from "@/lib/schedule/progress";
import {
  DEFAULT_THROUGHPUT_WEEKS,
  MIN_THROUGHPUT_WEEKS,
  type StatusEventLike,
  type TaskLike,
  type WeeklyThroughput,
} from "@/modules/insights/types";
import { dayIso, isoDay } from "@/lib/schedule/progress";
import {
  eventDay,
  weekStartMonday,
  weekStartsBetween,
} from "@/modules/insights/dates";

/** True when the event is a completion (enter done from a non-done state). */
export function isCompletionEvent(e: StatusEventLike): boolean {
  return e.to_status === "done" && e.from_status !== "done";
}

/**
 * Weekly completion counts for the last `weeks` Monday-start weeks ending at
 * the week of `asOf`. Includes zero-completion weeks.
 */
export function weeklyThroughputSeries(
  events: StatusEventLike[],
  asOf: string,
  weeks: number = DEFAULT_THROUGHPUT_WEEKS
): WeeklyThroughput[] {
  const endWeek = weekStartMonday(asOf);
  const startWeek = dayIso(isoDay(endWeek) - (Math.max(1, weeks) - 1) * 7);
  const buckets = new Map<string, number>();
  for (const w of weekStartsBetween(startWeek, endWeek)) {
    buckets.set(w, 0);
  }
  for (const e of events) {
    if (!isCompletionEvent(e)) continue;
    const w = weekStartMonday(eventDay(e.changed_at));
    if (buckets.has(w)) {
      buckets.set(w, (buckets.get(w) ?? 0) + 1);
    }
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([weekStart, completions]) => ({ weekStart, completions }));
}

/**
 * How many Monday weeks of status-event history exist up to asOf
 * (from earliest event day). 0 if no events.
 */
export function weeksOfEventHistory(
  events: StatusEventLike[],
  asOf: string
): number {
  if (!events.length) return 0;
  let earliest = eventDay(events[0]!.changed_at);
  for (const e of events) {
    const d = eventDay(e.changed_at);
    if (d < earliest) earliest = d;
  }
  const from = weekStartMonday(earliest);
  const to = weekStartMonday(asOf);
  if (to < from) return 0;
  return weekStartsBetween(from, to).length;
}

export function hasEnoughThroughputHistory(
  events: StatusEventLike[],
  asOf: string,
  minWeeks: number = MIN_THROUGHPUT_WEEKS
): boolean {
  return weeksOfEventHistory(events, asOf) >= minWeeks;
}

/** Incomplete leaf-ish tasks that still count toward backlog (not cancelled/N/A/done). */
export function remainingBacklog(tasks: TaskLike[]): number {
  const live = tasks.filter(
    (t) => !t.deleted_at && !isExcludedFromScheduleWeight(t.status)
  );
  const parents = new Set(
    live.map((t) => t.parent_id).filter((id): id is string => Boolean(id))
  );
  return live.filter(
    (t) => !parents.has(t.id) && t.status !== "done"
  ).length;
}

export function totalScopedTasks(tasks: TaskLike[]): number {
  const live = tasks.filter(
    (t) => !t.deleted_at && !isExcludedFromScheduleWeight(t.status)
  );
  const parents = new Set(
    live.map((t) => t.parent_id).filter((id): id is string => Boolean(id))
  );
  return live.filter((t) => !parents.has(t.id)).length;
}
