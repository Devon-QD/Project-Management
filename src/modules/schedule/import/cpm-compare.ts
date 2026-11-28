import {
  addDaysIso,
  computeCpm,
  cpmDurationDays,
  dayDelta,
  type CpmTask,
} from "@/lib/schedule/cpm";
import { constraintFromMsp } from "@/modules/schedule/constraints";
import type {
  CanonicalCalendar,
  CanonicalSchedule,
  TaskCpmDelta,
} from "@/modules/schedule/import/types";
import type { WorkCalendar } from "@/lib/working-days";

function calOf(c: CanonicalCalendar): WorkCalendar {
  return {
    weekdays: c.weekdays,
    exceptions: c.exceptions.map((e) => ({ date: e.date, working: e.working })),
  };
}

function originOf(parsed: CanonicalSchedule): string | null {
  const dates = parsed.tasks
    .map((t) => t.start)
    .filter((d): d is string => Boolean(d))
    .sort();
  return dates[0] ?? null;
}

/** CPM on the parsed file. File dates are not rewritten — this is a warning overlay. */
export function compareCanonicalToCpm(
  parsed: CanonicalSchedule
): TaskCpmDelta[] {
  const origin = originOf(parsed);
  if (!origin || !parsed.tasks.length) return [];
  const projectCal =
    parsed.calendars.find((c) => c.uid === parsed.projectCalendarUid) ??
    parsed.calendars.find((c) => c.isBase) ??
    parsed.calendars[0];
  const defaultCal = projectCal ? calOf(projectCal) : null;
  const calByUid = new Map(parsed.calendars.map((c) => [c.uid, calOf(c)]));

  const inputs: CpmTask[] = parsed.tasks.map((t) => {
    const cal =
      t.calendarUid != null
        ? (calByUid.get(t.calendarUid) ?? defaultCal)
        : defaultCal;
    const cstr = constraintFromMsp(t.constraintType);
    return {
      id: String(t.uid),
      duration_days: cpmDurationDays(t.start, t.finish, cal),
      links: t.predecessors.map((p) => ({
        id: String(p.uid),
        type: p.type,
        lag: p.lagDays,
      })),
      constraint: {
        type: cstr,
        offset: t.constraintDate ? dayDelta(origin, t.constraintDate) : null,
      },
    };
  });

  const results = computeCpm(inputs);
  const byId = new Map(results.map((r) => [r.id, r]));
  const out: TaskCpmDelta[] = [];
  for (const t of parsed.tasks) {
    const r = byId.get(String(t.uid));
    if (!r) continue;
    const cpmStart = addDaysIso(origin, r.es);
    const cpmFinish = addDaysIso(origin, r.ef);
    const startShiftDays = t.start ? dayDelta(t.start, cpmStart) : null;
    const finishShiftDays = t.finish ? dayDelta(t.finish, cpmFinish) : null;
    out.push({
      uid: t.uid,
      name: t.name,
      fileStart: t.start,
      fileFinish: t.finish,
      cpmStart,
      cpmFinish,
      startShiftDays,
      finishShiftDays,
    });
  }
  return out;
}

export function cpmWouldMove(delta: TaskCpmDelta) {
  return (
    (delta.startShiftDays != null && delta.startShiftDays !== 0) ||
    (delta.finishShiftDays != null && delta.finishShiftDays !== 0)
  );
}
