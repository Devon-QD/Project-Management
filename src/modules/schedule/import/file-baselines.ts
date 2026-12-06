/**
 * Microsoft Project's baselines from an imported file (1.38). Baseline 1–10
 * each become a numbered baseline; Baseline (0) becomes the import's own
 * baseline (“Imported · file”), with the file's duration, work and cost.
 *
 * Server only (writes the baseline store).
 */
import { baselineFigures } from "@/modules/schedule/baseline-figures";
import { baselineSlotLabel, createBaseline, type BaselineTask } from "@/modules/schedule/baselines";
import type { CanonicalBaseline, CanonicalSchedule } from "@/modules/schedule/import/types";
import type { Task } from "@/modules/tasks/store";

/** The file's baselines by number, each as task id → its entry. */
export function fileBaselineEntries(
  parsed: Pick<CanonicalSchedule, "tasks" | "minutesPerDay">,
  idByUid: ReadonlyMap<number, string>
): Map<number, Map<string, BaselineTask>> {
  const hpd = Math.max(1, (parsed.minutesPerDay || 480) / 60);
  const out = new Map<number, Map<string, BaselineTask>>();
  for (const t of parsed.tasks) {
    const id = idByUid.get(t.uid);
    if (!id) continue;
    for (const b of t.baselines ?? []) {
      let set = out.get(b.number);
      if (!set) out.set(b.number, (set = new Map()));
      set.set(id, entryOf(id, b, hpd, t.summary));
    }
  }
  return out;
}

function entryOf(id: string, b: CanonicalBaseline, hoursPerDay: number, summary: boolean): BaselineTask {
  return {
    id,
    start_date: b.start ?? b.finish,
    end_date: b.finish ?? b.start,
    duration: b.durationHours != null ? Math.round((b.durationHours / hoursPerDay) * 100) / 100 : null,
    // A summary's work and cost are its subtasks' added up: kept on the subtasks.
    work: summary ? null : b.workHours,
    cost: summary ? null : b.cost,
  };
}

/**
 * The import's baselines: Baseline 1–10 from the file, then “Imported ·
 * file”, which is the file's Baseline (0) where the file has one and the
 * imported dates (with duration, work and cost worked out now) elsewhere.
 * Returns the ids made, newest last.
 */
export function createImportBaselines(input: {
  projectId: string;
  filename: string;
  parsed: Pick<CanonicalSchedule, "tasks" | "minutesPerDay">;
  idByUid: ReadonlyMap<number, string>;
  live: Task[];
}): string[] {
  const ids: string[] = [];
  const sets = fileBaselineEntries(input.parsed, input.idByUid);
  const liveIds = new Set(input.live.map((t) => t.id));
  for (const [n, entries] of [...sets].sort(([a], [b]) => a - b)) {
    if (n === 0) continue;
    const tasks = input.live.filter((t) => entries.has(t.id));
    if (!tasks.length) continue;
    const b = createBaseline(input.projectId, `${baselineSlotLabel(n)} · ${input.filename}`, tasks, {
      slot: n,
      entry: (t) => entries.get(t.id) ?? null,
    });
    ids.push(b.id);
  }
  const zero = sets.get(0);
  const figures = baselineFigures(input.projectId, input.live);
  const fromFile = zero && [...zero.keys()].some((id) => liveIds.has(id));
  const snap = createBaseline(input.projectId, `Imported · ${input.filename}`, input.live, {
    // The file's Baseline (0): its cost by day isn't in the file, so earned
    // value costs its dates as before.
    figures: fromFile ? { tasks: figures.tasks, costs: null } : figures,
    slot: fromFile ? 0 : null,
    entry: fromFile ? (t) => zero!.get(t.id) ?? null : undefined,
  });
  ids.push(snap.id);
  return ids;
}
