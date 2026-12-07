/**
 * Update Project (1.35), as Microsoft Project's Project › Update Project.
 * Pure: the action feeds it the tasks, their working days and the status
 * date, and applies what it returns as one undoable save.
 *
 * - "complete": update work as complete through the status date. A task
 *   that should have started by then gets the progress the plan had for it:
 *   the share of its working days up to the status date ("proportional",
 *   Project's "Set 0% – 100% complete"), or only 100% for a task that should
 *   have finished ("binary", "Set 0% or 100% complete only"). Its actual
 *   start (and finish, when complete) are its planned dates. Progress
 *   already recorded is never lowered.
 * - "reschedule": reschedule unfinished work to start after the status date.
 *   A manual task behind schedule splits where its work stopped, and the
 *   rest resumes on the next working day after the status date; one that
 *   should have started and hasn't moves there whole. An automatic task
 *   that hasn't started gets "Start no earlier than" that day, as Project
 *   does, and automatic scheduling places it (one under way already resumes
 *   after the status date).
 */
import {
  addDays,
  countWork,
  nextWorking,
  piecesOf,
  rescheduleRemaining,
  segmentWorkDays,
  type TaskSegment,
} from "@/lib/schedule/segments";

type Works = (iso: string) => boolean;

export type UpdateMode = "complete" | "reschedule";
export type UpdateCompleteRule = "proportional" | "binary";

export type UpdateTaskInput = {
  id: string;
  title: string;
  start: string | null;
  finish: string | null;
  /** 0–100. */
  progress: number;
  status: string;
  actualStart: string | null;
  actualFinish: string | null;
  auto: boolean;
  summary: boolean;
  milestone: boolean;
  /** Dates locked (contract dates): never moved. */
  locked: boolean;
  segments: readonly TaskSegment[] | null;
  constraintType: string | null;
  constraintDate: string | null;
};

export type UpdateChange = {
  taskId: string;
  title: string;
  /** What happens, in words for the preview. */
  what: string;
  progress?: { from: number; to: number };
  status?: "in_progress" | "done";
  actualStart?: string;
  actualFinish?: string;
  /** New span (and pieces: two or more = split; empty = one piece). */
  dates?: { start: string; finish: string; segments: TaskSegment[] };
  constraint?: { type: "SNET"; date: string };
  /**
   * Not an edit of its own: automatic scheduling moves this task as a
   * result of the others (work left resuming after the status date, or
   * following its links). Shown in the preview; saved by the scheduling
   * pass, and undone with the rest (1.51).
   */
  follows?: { start: string; finish: string };
};

export type UpdateSkip = { taskId: string; title: string; why: string };

export type UpdatePlan = { changes: UpdateChange[]; skipped: UpdateSkip[] };

const CLOSED = new Set(["done", "cancelled", "na"]);
/** Constraints that pin a start or finish: Update Project leaves these tasks alone. */
const PINNED = new Set(["MSO", "MFO", "SNLT", "FNLT"]);

const day = (iso: string) => iso.slice(0, 10);
const validDay = (v: string | null | undefined): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v);

const fmt = (iso: string) => {
  const d = new Date(`${day(iso)}T12:00:00Z`);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
};

export function planUpdateProject(
  tasks: readonly UpdateTaskInput[],
  worksOf: (t: UpdateTaskInput) => Works,
  opts: { statusDate: string; mode: UpdateMode; complete?: UpdateCompleteRule }
): UpdatePlan {
  const status = day(opts.statusDate);
  const changes: UpdateChange[] = [];
  const skipped: UpdateSkip[] = [];
  const resume = (works: Works) => nextWorking(addDays(status, 1), works);

  for (const t of tasks) {
    if (t.summary || CLOSED.has(t.status) || t.progress >= 100) continue;
    if (!validDay(t.start)) continue;
    const works = worksOf(t);
    const pieces = piecesOf({ start: t.start, finish: t.finish }, t.segments, works);
    if (!pieces.length) continue;
    const first = pieces[0]!.start;
    const last = pieces[pieces.length - 1]!.finish;
    if (first > status) continue; // not due yet

    if (opts.mode === "complete") {
      let to: number;
      if (t.milestone || last <= status) to = 100;
      else if (opts.complete === "binary") continue;
      else {
        const total = segmentWorkDays(pieces, works);
        let due = 0;
        for (const p of pieces) {
          if (p.start > status) break;
          due += countWork(p.start, p.finish < status ? p.finish : status, works);
        }
        to = total > 0 ? Math.min(99, Math.round((due / total) * 100)) : 0;
      }
      if (to <= t.progress) continue;
      const done = to >= 100;
      changes.push({
        taskId: t.id,
        title: t.title,
        what: done ? `Complete (100%)` : `${t.progress}% → ${to}% complete`,
        progress: { from: t.progress, to },
        status: done ? "done" : "in_progress",
        actualStart: t.actualStart ?? first,
        ...(done ? { actualFinish: t.actualFinish ?? last } : {}),
      });
      continue;
    }

    // reschedule
    const started = t.progress > 0 || validDay(t.actualStart);
    const constraint = (t.constraintType ?? "ASAP").toUpperCase();
    if (t.auto) {
      if (started) continue; // automatic scheduling resumes it after the status date
      if (PINNED.has(constraint)) {
        skipped.push({ taskId: t.id, title: t.title, why: `It has a “${constraint}” constraint.` });
        continue;
      }
      const date = resume(works);
      if (constraint === "SNET" && validDay(t.constraintDate) && day(t.constraintDate) >= date) continue;
      changes.push({
        taskId: t.id,
        title: t.title,
        what: `Starts no earlier than ${fmt(date)}`,
        constraint: { type: "SNET", date },
      });
      continue;
    }
    if (t.locked) {
      skipped.push({ taskId: t.id, title: t.title, why: "Its dates are locked." });
      continue;
    }
    if (validDay(t.actualStart) && t.progress <= 0) {
      skipped.push({ taskId: t.id, title: t.title, why: "It has started but has no % complete: give it one first." });
      continue;
    }
    const res = rescheduleRemaining(
      { start: t.start, finish: t.finish, segments: t.segments, progress: t.progress, statusDate: status },
      works
    );
    if ("error" in res) {
      if (!/on track/i.test(res.error)) skipped.push({ taskId: t.id, title: t.title, why: res.error });
      continue;
    }
    changes.push({
      taskId: t.id,
      title: t.title,
      what: started
        ? `Work left resumes ${fmt(res.segments.length >= 2 ? res.segments[res.segments.length - 1]!.start : res.start)}; finishes ${fmt(res.finish)}`
        : `Moves to ${fmt(res.start)} – ${fmt(res.finish)}`,
      dates: { start: res.start, finish: res.finish, segments: res.segments },
    });
  }
  return { changes, skipped };
}
