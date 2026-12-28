import type { Task } from "@/modules/tasks/store";

export type SummaryDatesTask = Partial<
  Pick<Task, "id" | "parent_id" | "schedule_mode" | "inactive" | "deleted_at" | "start_time" | "end_time">
> &
  Pick<Task, "start_date" | "end_date">;

/**
 * A summary runs from its first task's start to its last task's finish, as in
 * Microsoft Project; the dates stored on it can be old, since moving a task
 * does not write to the summary above it (1.57). This gives the list with each
 * summary's dates worked out for display. Kept as stored: a manual summary's
 * own dates, and a summary none of whose tasks has dates. Inactive tasks count
 * only when there is nothing else. The same list comes back when nothing
 * differs, and tasks that are right keep their identity.
 */
export function withSummaryDates<T extends SummaryDatesTask>(tasks: T[]): T[] {
  const kids = new Map<string, T[]>();
  for (const t of tasks) {
    if (!t.parent_id || t.deleted_at) continue;
    const list = kids.get(t.parent_id);
    if (list) list.push(t);
    else kids.set(t.parent_id, [t]);
  }
  if (!kids.size) return tasks;

  type Dates = { start: string | null; end: string | null };
  const done = new Map<string, Dates>();
  const visiting = new Set<string>();
  const own = (t: T): Dates => ({ start: t.start_date ?? t.end_date, end: t.end_date ?? t.start_date });
  const datesOf = (t: T): Dates => {
    const under = t.id ? kids.get(t.id) : undefined;
    if (!under || !t.id || visiting.has(t.id)) return own(t);
    const known = done.get(t.id);
    if (known) return known;
    let out = own(t);
    if (t.schedule_mode !== "manual" || !out.start) {
      visiting.add(t.id);
      const active: Dates = { start: null, end: null };
      const inactive: Dates = { start: null, end: null };
      for (const k of under) {
        const d = datesOf(k);
        const into = k.inactive ? inactive : active;
        if (d.start && (!into.start || d.start < into.start)) into.start = d.start;
        if (d.end && (!into.end || d.end > into.end)) into.end = d.end;
      }
      visiting.delete(t.id);
      if (active.start) out = active;
      else if (inactive.start) out = inactive;
    }
    done.set(t.id, out);
    return out;
  };

  let changed = false;
  const list = tasks.map((t) => {
    if (!t.id || t.deleted_at || !kids.has(t.id)) return t;
    const d = datesOf(t);
    if (d.start?.slice(0, 10) === t.start_date?.slice(0, 10) && d.end?.slice(0, 10) === t.end_date?.slice(0, 10)) return t;
    changed = true;
    // Its times of day belonged to the old dates.
    return { ...t, start_date: d.start, end_date: d.end, start_time: null, end_time: null };
  });
  return changed ? list : tasks;
}
