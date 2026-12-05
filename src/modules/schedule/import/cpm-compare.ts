import {
  addDaysIso,
  computeCpm,
  dayDelta,
  type CpmConstraintType,
  type CpmLink,
  type CpmTask,
} from "@/lib/schedule/cpm";
import { constraintFromMsp } from "@/modules/schedule/constraints";
import type {
  CanonicalCalendar,
  CanonicalPredecessor,
  CanonicalSchedule,
  CanonicalTask,
  TaskCpmDelta,
} from "@/modules/schedule/import/types";
import {
  countWorkingDays,
  workingDayAxis,
  type WorkCalendar,
  type WorkingDayAxis,
} from "@/lib/working-days";

function calOf(c: CanonicalCalendar): WorkCalendar {
  return {
    weekdays: c.weekdays,
    exceptions: c.exceptions.map((e) => ({ date: e.date, working: e.working })),
  };
}

function originOf(tasks: CanonicalTask[]): string | null {
  const dates = tasks
    .map((t) => t.start)
    .filter((d): d is string => Boolean(d))
    .sort();
  return dates[0] ?? null;
}

const FINISH_CONSTRAINTS = new Set<CpmConstraintType>(["FNET", "FNLT", "MFO"]);

/**
 * Summary rows only frame their children. Microsoft Project applies a
 * summary's links to every task under it, so links to or from a summary are
 * re-pointed at its leaf tasks and the summary itself stays out of the CPM.
 */
function outline(tasks: CanonicalTask[]) {
  const leavesOf = new Map<number, number[]>();
  const summaryAncestors = new Map<number, number[]>();
  const stack: CanonicalTask[] = [];
  for (const t of tasks) {
    while (stack.length && (stack.at(-1)?.outlineLevel ?? 0) >= t.outlineLevel) {
      stack.pop();
    }
    const ancestors = stack.filter((s) => s.summary).map((s) => s.uid);
    summaryAncestors.set(t.uid, ancestors);
    if (!t.summary) {
      for (const a of ancestors) {
        const list = leavesOf.get(a) ?? [];
        list.push(t.uid);
        leavesOf.set(a, list);
      }
    }
    stack.push(t);
  }
  return { leavesOf, summaryAncestors };
}

function started(t: CanonicalTask) {
  return Boolean(t.actualStart) || t.percent > 0;
}

/**
 * Project lets any task carry the milestone flag, even one with a duration.
 * Only a milestone that starts and ends on the same day is a zero-length event.
 */
function zeroLength(t: CanonicalTask) {
  return (
    t.milestone &&
    (!t.start || !t.finish || t.start.slice(0, 10) === t.finish.slice(0, 10))
  );
}

/**
 * CPM on the parsed file, counted in working days on the project calendar so
 * a file that Microsoft Project scheduled itself comes back unchanged. File
 * dates are not rewritten: this only lists tasks whose dates differ.
 */
export function compareCanonicalToCpm(
  parsed: CanonicalSchedule
): TaskCpmDelta[] {
  const leaves = parsed.tasks.filter((t) => !t.summary);
  const origin = originOf(leaves);
  if (!origin || !leaves.length) return [];

  const projectRow =
    parsed.calendars.find((c) => c.uid === parsed.projectCalendarUid) ??
    parsed.calendars.find((c) => c.isBase) ??
    parsed.calendars[0];
  const projectCal = projectRow ? calOf(projectRow) : null;
  const calByUid = new Map(parsed.calendars.map((c) => [c.uid, calOf(c)]));
  const axis: WorkingDayAxis = workingDayAxis(origin, projectCal);

  const byUid = new Map(parsed.tasks.map((t) => [t.uid, t]));
  const { leavesOf, summaryAncestors } = outline(parsed.tasks);

  const expand = (p: CanonicalPredecessor): CpmLink[] => {
    const pred = byUid.get(p.uid);
    const ids = pred?.summary ? (leavesOf.get(p.uid) ?? []) : [p.uid];
    return ids.map((id) => ({ id: String(id), type: p.type, lag: p.lagDays }));
  };

  const durationOf = (t: CanonicalTask) => {
    if (zeroLength(t)) return 0;
    if (!t.start || !t.finish) return 1;
    const own =
      t.calendarUid != null && t.calendarUid !== projectRow?.uid
        ? calByUid.get(t.calendarUid)
        : undefined;
    if (own) return Math.max(1, countWorkingDays(t.start, t.finish, own));
    return Math.max(1, axis.index(addDaysIso(t.finish, 1)) - axis.index(t.start));
  };

  const inputs: CpmTask[] = leaves.map((t) => {
    const links = [
      ...t.predecessors.flatMap(expand),
      ...(summaryAncestors.get(t.uid) ?? []).flatMap((a) =>
        (byUid.get(a)?.predecessors ?? []).flatMap(expand)
      ),
    ];
    let constraint: CpmTask["constraint"];
    if (started(t) && t.start) {
      // Work already under way keeps its real start.
      constraint = { type: "MSO", offset: axis.index(t.start) };
    } else {
      const type = constraintFromMsp(t.constraintType);
      const date = t.constraintDate?.slice(0, 10);
      constraint = {
        type,
        offset: date
          ? axis.index(FINISH_CONSTRAINTS.has(type) ? addDaysIso(date, 1) : date)
          : null,
      };
    }
    return {
      id: String(t.uid),
      duration_days: durationOf(t),
      milestone: zeroLength(t),
      links,
      constraint,
      // Caps late dates only (and pulls an ALAP task in to finish on it).
      deadline: t.deadline ? axis.index(addDaysIso(t.deadline.slice(0, 10), 1)) : null,
    };
  });

  const results = computeCpm(inputs);
  const byId = new Map(results.map((r) => [r.id, r]));
  const out: TaskCpmDelta[] = [];
  for (const t of leaves) {
    const r = byId.get(String(t.uid));
    if (!r) continue;
    let cpmStart: string;
    let cpmFinish: string;
    if (zeroLength(t)) {
      // A milestone sits on a boundary: the end of the day before (driven by
      // a finish) or the start of the day itself. Either reads as unmoved.
      const onDay = axis.at(r.es);
      const dayBefore = r.es > 0 ? axis.at(r.es - 1) : onDay;
      const fileDay = t.start ?? t.finish;
      cpmStart =
        fileDay &&
        Math.abs(dayDelta(fileDay, dayBefore)) < Math.abs(dayDelta(fileDay, onDay))
          ? dayBefore
          : onDay;
      cpmFinish = cpmStart;
    } else {
      cpmStart = axis.at(r.es);
      cpmFinish = axis.at(Math.max(r.es, r.ef - 1));
    }
    out.push({
      uid: t.uid,
      name: t.name,
      fileStart: t.start,
      fileFinish: t.finish,
      cpmStart,
      cpmFinish,
      startShiftDays: t.start ? dayDelta(t.start, cpmStart) : null,
      finishShiftDays: t.finish ? dayDelta(t.finish, cpmFinish) : null,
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
