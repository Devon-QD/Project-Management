/**
 * Update review (1.50.0): what a schedule update changed, the way a
 * reviewer reads it before accepting it. Compares the schedule before the
 * update with the schedule after it:
 * - the forecast finish and the critical path (tasks that joined or left it);
 * - float lost on unfinished tasks;
 * - actual dates that were already recorded and changed (a red flag:
 *   history should not be rewritten);
 * - progress that went backwards, durations, links and constraints;
 * - the 14 checks before and after.
 *
 * Pure. Tasks pair by id (Append and Match keep ids), then by the file's task
 * ID, then by WBS and name (Replace makes new tasks).
 */
import { runScheduleChecks } from "@/modules/schedule/quality/checks";
import {
  CONSTRAINT_LABELS,
  type QualityLink,
  type QualitySnapshot,
  type QualityTask,
  type ReviewTask,
  type UpdateReview,
} from "@/modules/schedule/quality/types";

/** Items kept per list (the counts stay exact). */
export const REVIEW_CAP = 15;
/** Tasks kept per check in a stored review. */
export const REVIEW_CHECK_SAMPLE = 10;
/** Float lost before a task is listed (working days). */
export const FLOAT_EROSION_DAYS = 5;

const EPS = 1e-6;

function calDays(a: string | null, b: string | null): number | null {
  if (!a || !b) return null;
  const d = (Date.parse(`${b.slice(0, 10)}T00:00:00Z`) - Date.parse(`${a.slice(0, 10)}T00:00:00Z`)) / 86_400_000;
  return Number.isFinite(d) ? Math.round(d) : null;
}

const ref = (t: QualityTask): ReviewTask => ({ id: t.id, name: t.name, wbs: t.wbs });
const round1 = (n: number) => Math.round(n * 10) / 10;

function constraintText(t: QualityTask): string | null {
  if (!t.constraint || t.constraint === "ASAP") return null;
  const name = CONSTRAINT_LABELS[t.constraint] ?? t.constraint;
  return t.constraintDate ? `${name} ${t.constraintDate.slice(0, 10)}` : name;
}

/** before id → after task. */
function pairTasks(before: readonly QualityTask[], after: readonly QualityTask[]): Map<string, QualityTask> {
  const out = new Map<string, QualityTask>();
  const used = new Set<string>();
  const afterById = new Map(after.map((t) => [t.id, t]));
  const byUid = new Map<string, QualityTask[]>();
  const byKey = new Map<string, QualityTask[]>();
  const key = (t: QualityTask) => `${(t.wbs ?? "").trim()}\u0000${t.name.trim().toLowerCase()}`;
  for (const t of after) {
    if (t.uid) (byUid.get(t.uid) ?? byUid.set(t.uid, []).get(t.uid)!).push(t);
    (byKey.get(key(t)) ?? byKey.set(key(t), []).get(key(t))!).push(t);
  }
  const take = (list: QualityTask[] | undefined) => {
    const hit = list?.find((t) => !used.has(t.id));
    if (hit) used.add(hit.id);
    return hit;
  };
  // Ids first, for every task, so a later uid / key match can't steal one.
  for (const b of before) {
    const a = afterById.get(b.id);
    if (a) {
      out.set(b.id, a);
      used.add(a.id);
    }
  }
  for (const b of before) {
    if (out.has(b.id)) continue;
    const a = (b.uid ? take(byUid.get(b.uid)) : undefined) ?? take(byKey.get(key(b)));
    if (a) out.set(b.id, a);
  }
  return out;
}

export function reviewUpdate(before: QualitySnapshot | null, after: QualitySnapshot): UpdateReview {
  const checks = runScheduleChecks(after, { sample: REVIEW_CHECK_SAMPLE });
  const afterActs = after.tasks.filter((t) => !t.summary);
  const criticalAfter = afterActs.filter((t) => t.critical).length;
  const empty = !before || before.tasks.length === 0;
  const base: UpdateReview = {
    version: 1,
    statusDateBefore: before?.statusDate ?? null,
    statusDateAfter: after.statusDate,
    finishBefore: before?.finish ?? null,
    finishAfter: after.finish,
    finishShiftDays: calDays(before?.finish ?? null, after.finish),
    criticalBefore: before ? before.tasks.filter((t) => !t.summary && t.critical).length : 0,
    criticalAfter,
    becameCritical: [],
    becameCriticalCount: 0,
    leftCritical: [],
    leftCriticalCount: 0,
    floatEroded: [],
    floatErodedCount: 0,
    actualsChanged: [],
    actualsChangedCount: 0,
    progressBack: [],
    progressBackCount: 0,
    durationChanged: [],
    durationChangedCount: 0,
    links: { added: 0, removed: 0, changed: 0, items: [] },
    constraints: { added: 0, removed: 0, changed: 0, items: [] },
    checksBefore: null,
    checks,
  };
  if (empty || !before) return base;

  base.checksBefore = runScheduleChecks(before, { sample: 0 }).checks.map((c) => ({
    id: c.id,
    status: c.status,
    result: c.result,
  }));

  const pairs = pairTasks(before.tasks, after.tasks);
  const pairedAfter = new Set([...pairs.values()].map((t) => t.id));
  const becameCritical: ReviewTask[] = [];
  const leftCritical: ReviewTask[] = [];
  const floatEroded: UpdateReview["floatEroded"] = [];
  const actualsChanged: UpdateReview["actualsChanged"] = [];
  const progressBack: UpdateReview["progressBack"] = [];
  const durationChanged: UpdateReview["durationChanged"] = [];
  const constraintItems: UpdateReview["constraints"]["items"] = [];
  let cAdded = 0;
  let cRemoved = 0;
  let cChanged = 0;

  for (const b of before.tasks) {
    const a = pairs.get(b.id);
    if (!a || a.summary || b.summary) continue;
    if (a.critical && !b.critical && !a.complete) becameCritical.push(ref(a));
    if (b.critical && !a.critical && !a.complete) leftCritical.push(ref(a));
    if (!a.complete && a.float != null && b.float != null && b.float - a.float >= FLOAT_EROSION_DAYS - EPS) {
      floatEroded.push({ ...ref(a), before: round1(b.float), after: round1(a.float) });
    }
    if (b.actualStart && (a.actualStart ?? null)?.slice(0, 10) !== b.actualStart.slice(0, 10)) {
      actualsChanged.push({ ...ref(a), field: "start", before: b.actualStart, after: a.actualStart });
    }
    if (b.actualFinish && (a.actualFinish ?? null)?.slice(0, 10) !== b.actualFinish.slice(0, 10)) {
      actualsChanged.push({ ...ref(a), field: "finish", before: b.actualFinish, after: a.actualFinish });
    }
    if (a.progress < b.progress - 0.5) {
      progressBack.push({ ...ref(a), before: Math.round(b.progress), after: Math.round(a.progress) });
    }
    if (!a.complete && !a.milestone && Math.abs(a.duration - b.duration) >= 1 - EPS) {
      durationChanged.push({ ...ref(a), before: round1(b.duration), after: round1(a.duration) });
    }
    const cb = constraintText(b);
    const ca = constraintText(a);
    if (cb !== ca) {
      if (!cb) cAdded += 1;
      else if (!ca) cRemoved += 1;
      else cChanged += 1;
      constraintItems.push({ ...ref(a), before: cb, after: ca });
    }
  }
  // New tasks that arrive critical.
  for (const a of afterActs) {
    if (!pairedAfter.has(a.id) && a.critical && !a.complete) becameCritical.push(ref(a));
  }

  // Links, with before ids read as their after tasks.
  const nameOf = new Map(after.tasks.map((t) => [t.id, `${t.wbs ? `${t.wbs} ` : ""}${t.name}`]));
  const beforeName = new Map(before.tasks.map((t) => [t.id, `${t.wbs ? `${t.wbs} ` : ""}${t.name}`]));
  const linkKey = (p: string, s: string) => `${p}>${s}`;
  const beforeLinks = new Map<string, QualityLink>();
  for (const l of before.links) {
    const p = pairs.get(l.pred)?.id;
    const s = pairs.get(l.succ)?.id;
    // A link to a removed task is counted as removed under its old names.
    beforeLinks.set(p && s ? linkKey(p, s) : `old:${linkKey(l.pred, l.succ)}`, l);
  }
  const afterLinks = new Map<string, QualityLink>();
  for (const l of after.links) afterLinks.set(linkKey(l.pred, l.succ), l);
  const linkItems: UpdateReview["links"]["items"] = [];
  let lAdded = 0;
  let lRemoved = 0;
  let lChanged = 0;
  const lag = (n: number) => (Math.abs(n) < EPS ? "" : ` ${n > 0 ? "+" : "−"}${Math.abs(round1(n))}d`);
  for (const [k, l] of afterLinks) {
    const old = beforeLinks.get(k);
    if (!old) {
      lAdded += 1;
      linkItems.push({ pred: nameOf.get(l.pred) ?? l.pred, succ: nameOf.get(l.succ) ?? l.succ, what: `added ${l.type}${lag(l.lag)}` });
    } else if (old.type !== l.type || Math.abs(old.lag - l.lag) > EPS) {
      lChanged += 1;
      linkItems.push({
        pred: nameOf.get(l.pred) ?? l.pred,
        succ: nameOf.get(l.succ) ?? l.succ,
        what: `${old.type}${lag(old.lag)} → ${l.type}${lag(l.lag)}`,
      });
    }
  }
  for (const [k, l] of beforeLinks) {
    if (afterLinks.has(k)) continue;
    lRemoved += 1;
    // Named as they were before the update (a removed task has no new name).
    linkItems.push({
      pred: beforeName.get(l.pred) ?? l.pred,
      succ: beforeName.get(l.succ) ?? l.succ,
      what: `removed ${l.type}${lag(l.lag)}`,
    });
  }

  const cap = <T>(list: T[]) => list.slice(0, REVIEW_CAP);
  floatEroded.sort((x, y) => y.before - y.after - (x.before - x.after));
  durationChanged.sort((x, y) => Math.abs(y.after - y.before) - Math.abs(x.after - x.before));
  progressBack.sort((x, y) => y.before - y.after - (x.before - x.after));

  return {
    ...base,
    becameCritical: cap(becameCritical),
    becameCriticalCount: becameCritical.length,
    leftCritical: cap(leftCritical),
    leftCriticalCount: leftCritical.length,
    floatEroded: cap(floatEroded),
    floatErodedCount: floatEroded.length,
    actualsChanged: cap(actualsChanged),
    actualsChangedCount: actualsChanged.length,
    progressBack: cap(progressBack),
    progressBackCount: progressBack.length,
    durationChanged: cap(durationChanged),
    durationChangedCount: durationChanged.length,
    links: { added: lAdded, removed: lRemoved, changed: lChanged, items: cap(linkItems) },
    constraints: { added: cAdded, removed: cRemoved, changed: cChanged, items: cap(constraintItems) },
  };
}

/** Checks that pass after the update but failed before, and the reverse. */
export function checkMovement(review: UpdateReview): { fixed: string[]; broke: string[] } {
  if (!review.checksBefore) return { fixed: [], broke: [] };
  const before = new Map(review.checksBefore.map((c) => [c.id, c.status]));
  const fixed: string[] = [];
  const broke: string[] = [];
  for (const c of review.checks.checks) {
    const b = before.get(c.id);
    if (b === "fail" && c.status === "pass") fixed.push(c.name);
    if (b === "pass" && c.status === "fail") broke.push(c.name);
  }
  return { fixed, broke };
}

/** Checks passed before the update, out of those that applied; null when none applied. */
export function passedBefore(review: UpdateReview): { passed: number; applicable: number } | null {
  if (!review.checksBefore) return null;
  const applicable = review.checksBefore.filter((c) => c.status !== "na").length;
  return { passed: review.checksBefore.filter((c) => c.status === "pass").length, applicable };
}
