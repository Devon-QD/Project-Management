/**
 * "What did this import change?" — computed once at apply time from the
 * project's tasks before and after, stored on the import batch
 * (schedule_import_batches.change_summary) and shown in Import history.
 *
 * Stored, not recomputed, so the history stays true after later edits.
 */

export type ChangeTask = {
  id: string;
  title: string;
  wbs_code?: string | null;
  start_date: string | null;
  end_date: string | null;
  progress: number;
  deleted_at?: string | null;
};

export type MovedTask = {
  name: string;
  wbs: string | null;
  startBefore: string | null;
  startAfter: string | null;
  finishBefore: string | null;
  finishAfter: string | null;
  /** Calendar days the finish moved (+ later, − earlier). */
  finishShiftDays: number | null;
};

export type ImportChangeSummary = {
  added: number;
  removed: number;
  moved: number;
  progressChanged: number;
  renamed: number;
  projectFinishBefore: string | null;
  projectFinishAfter: string | null;
  projectFinishShiftDays: number | null;
  /** Detail rows, largest finish shift first (capped). */
  movedTasks: MovedTask[];
  addedTasks: { name: string; start: string | null; finish: string | null }[];
  removedTasks: { name: string }[];
  progressTasks: { name: string; before: number; after: number }[];
  truncated: boolean;
};

const DETAIL_CAP = 100;

function days(a: string | null, b: string | null): number | null {
  if (!a || !b) return null;
  const d = (Date.parse(`${b.slice(0, 10)}T00:00:00Z`) - Date.parse(`${a.slice(0, 10)}T00:00:00Z`)) / 86_400_000;
  return Number.isFinite(d) ? Math.round(d) : null;
}

function latest(tasks: ChangeTask[]): string | null {
  let max: string | null = null;
  for (const t of tasks) {
    const f = t.end_date?.slice(0, 10) ?? null;
    if (f && (!max || f > max)) max = f;
  }
  return max;
}

const live = (t: ChangeTask) => !t.deleted_at;

/** Snapshot only the fields the summary needs (cheap to hold during apply). */
export function snapshotForChange(tasks: readonly ChangeTask[]): ChangeTask[] {
  return tasks.filter(live).map((t) => ({
    id: t.id,
    title: t.title,
    wbs_code: t.wbs_code ?? null,
    start_date: t.start_date,
    end_date: t.end_date,
    progress: t.progress,
  }));
}

/**
 * Match before/after by task id first (append / match / update keep ids),
 * then by WBS + name, then by name (replace mode recreates tasks).
 */
export function summarizeImportChange(
  beforeAll: readonly ChangeTask[],
  afterAll: readonly ChangeTask[]
): ImportChangeSummary {
  const before = beforeAll.filter(live);
  const after = afterAll.filter(live);
  const byId = new Map(before.map((t) => [t.id, t]));
  const key = (t: ChangeTask) => `${(t.wbs_code ?? "").trim()}\u0000${t.title.trim().toLowerCase()}`;
  const byKey = new Map<string, ChangeTask[]>();
  const byName = new Map<string, ChangeTask[]>();
  for (const t of before) {
    byKey.set(key(t), [...(byKey.get(key(t)) ?? []), t]);
    const n = t.title.trim().toLowerCase();
    byName.set(n, [...(byName.get(n) ?? []), t]);
  }
  const used = new Set<string>();
  const take = (list: ChangeTask[] | undefined) => {
    const hit = list?.find((t) => !used.has(t.id));
    if (hit) used.add(hit.id);
    return hit;
  };

  const moved: MovedTask[] = [];
  const added: ImportChangeSummary["addedTasks"] = [];
  const progressTasks: ImportChangeSummary["progressTasks"] = [];
  let renamed = 0;

  for (const a of after) {
    let b = byId.get(a.id);
    if (b && !used.has(b.id)) used.add(b.id);
    else b = take(byKey.get(key(a))) ?? take(byName.get(a.title.trim().toLowerCase()));
    if (!b) {
      added.push({ name: a.title, start: a.start_date, finish: a.end_date });
      continue;
    }
    if (b.title.trim() !== a.title.trim()) renamed += 1;
    const sMoved = (b.start_date ?? null)?.slice(0, 10) !== (a.start_date ?? null)?.slice(0, 10);
    const fMoved = (b.end_date ?? null)?.slice(0, 10) !== (a.end_date ?? null)?.slice(0, 10);
    if (sMoved || fMoved) {
      moved.push({
        name: a.title,
        wbs: a.wbs_code ?? null,
        startBefore: b.start_date,
        startAfter: a.start_date,
        finishBefore: b.end_date,
        finishAfter: a.end_date,
        finishShiftDays: days(b.end_date, a.end_date),
      });
    }
    if (Math.round(b.progress) !== Math.round(a.progress)) {
      progressTasks.push({ name: a.title, before: Math.round(b.progress), after: Math.round(a.progress) });
    }
  }
  const removed = before.filter((t) => !used.has(t.id)).map((t) => ({ name: t.title }));

  moved.sort((x, y) => Math.abs(y.finishShiftDays ?? 0) - Math.abs(x.finishShiftDays ?? 0));
  const fb = latest(before);
  const fa = latest(after);
  const truncated =
    moved.length > DETAIL_CAP || added.length > DETAIL_CAP || removed.length > DETAIL_CAP || progressTasks.length > DETAIL_CAP;
  return {
    added: added.length,
    removed: removed.length,
    moved: moved.length,
    progressChanged: progressTasks.length,
    renamed,
    projectFinishBefore: fb,
    projectFinishAfter: fa,
    projectFinishShiftDays: days(fb, fa),
    movedTasks: moved.slice(0, DETAIL_CAP),
    addedTasks: added.slice(0, DETAIL_CAP),
    removedTasks: removed.slice(0, DETAIL_CAP),
    progressTasks: progressTasks.slice(0, DETAIL_CAP),
    truncated,
  };
}

export function parseChangeSummary(raw: string | null | undefined): ImportChangeSummary | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ImportChangeSummary;
  } catch {
    return null;
  }
}
