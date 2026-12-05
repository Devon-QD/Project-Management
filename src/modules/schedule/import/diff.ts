/**
 * Match-mode schedule diff: CanonicalSchedule vs live project tasks.
 * Match keys reuse `findMatch` (WBS then import_uid).
 *
 * Agent C: call `diffScheduleImport` for the compare step, then
 * `applyScheduleDiffSelection` for accept all / reject all / accept selected.
 */

import { dayDelta } from "@/lib/schedule/cpm";
import { findMatch } from "@/modules/schedule/import/apply";
import {
  inspectTaskProtection,
  type ProtectionReason,
  type ScheduleDiffField,
} from "@/modules/schedule/import/protection";
import {
  listAssignments,
  listResources,
} from "@/modules/schedule/import/store";
import type {
  CanonicalSchedule,
  CanonicalTask,
} from "@/modules/schedule/import/types";
import { outlineCodesFromLevels } from "@/modules/tasks/wbs";
import {
  listTasks,
  type Task,
  type TaskDependency,
} from "@/modules/tasks/store";

export const SCHEDULE_DIFF_KINDS = [
  "added",
  "removed",
  "modified",
  "unchanged",
] as const;
export type ScheduleDiffKind = (typeof SCHEDULE_DIFF_KINDS)[number];

export type ScheduleFieldChange = {
  field: ScheduleDiffField;
  before: string | number | null;
  after: string | number | null;
};

export type ScheduleDiffChange = {
  /** Stable id for selective apply (`add:3`, `mod:<taskId>`, `rm:<taskId>`). */
  id: string;
  kind: ScheduleDiffKind;
  matchKey: "wbs" | "import_uid" | null;
  importUid: number | null;
  liveTaskId: string | null;
  wbs: string | null;
  name: string;
  fields: ScheduleFieldChange[];
  protection: ProtectionReason[];
  /** Locked / contract / time-bar — do not auto-apply schedule updates. */
  skipScheduleUpdate: boolean;
  /** Soft-delete refused even with confirm. */
  blockRemoval: boolean;
  /** Soft-delete needs confirmRemovals. */
  confirmRemoval: boolean;
};

export type ScheduleImportDiff = {
  projectId: string;
  changes: ScheduleDiffChange[];
  summary: {
    added: number;
    removed: number;
    modified: number;
    unchanged: number;
    protectedUpdates: number;
    removalsNeedingConfirm: number;
    removalsBlocked: number;
  };
};

function durationLabel(start: string | null, finish: string | null): number | null {
  if (!start || !finish) return null;
  return Math.max(0, dayDelta(start.slice(0, 10), finish.slice(0, 10)));
}

function depKey(d: { uid?: number; type: string; lagDays?: number; depends_on_task_id?: string }) {
  if (d.uid != null) {
    return `${d.uid}:${d.type}:${d.lagDays ?? 0}`;
  }
  return `${d.depends_on_task_id}:${d.type}:${d.lagDays ?? 0}`;
}

function liveDepsLabel(
  deps: TaskDependency[],
  idToUid: Map<string, string>
): string {
  return deps
    .map((d) => {
      const uid = idToUid.get(d.depends_on_task_id) ?? d.depends_on_task_id;
      return `${uid}:${d.type}:${d.lag_days ?? 0}`;
    })
    .sort()
    .join("|");
}

function importDepsLabel(t: CanonicalTask): string {
  return t.predecessors
    .map((p) => depKey({ uid: p.uid, type: p.type, lagDays: p.lagDays }))
    .sort()
    .join("|");
}

function liveResourcesLabel(projectId: string, taskId: string): string {
  const resById = new Map(listResources(projectId).map((r) => [r.id, r.name]));
  return listAssignments(projectId)
    .filter((a) => a.task_id === taskId)
    .map((a) => `${resById.get(a.resource_id) ?? a.resource_id}:${a.units}`)
    .sort()
    .join("|");
}

function importResourcesLabel(
  parsed: CanonicalSchedule,
  taskUid: number
): string {
  const resByUid = new Map(parsed.resources.map((r) => [r.uid, r.name]));
  return parsed.assignments
    .filter((a) => a.taskUid === taskUid)
    .map((a) => `${resByUid.get(a.resourceUid) ?? a.resourceUid}:${a.units}`)
    .sort()
    .join("|");
}

function matchKeyOf(
  live: Task,
  t: CanonicalTask
): "wbs" | "import_uid" {
  if (
    t.wbs &&
    (live.wbs_code ?? "").toLowerCase() === t.wbs.toLowerCase()
  ) {
    return "wbs";
  }
  return "import_uid";
}

function fieldChanges(
  live: Task,
  t: CanonicalTask,
  parsed: CanonicalSchedule,
  idToUid: Map<string, string>
): ScheduleFieldChange[] {
  const out: ScheduleFieldChange[] = [];
  const push = (
    field: ScheduleDiffField,
    before: string | number | null,
    after: string | number | null
  ) => {
    if (before === after) return;
    out.push({ field, before, after });
  };

  push("name", live.title, t.name);
  push(
    "dates",
    `${live.start_date ?? ""}→${live.end_date ?? ""}`,
    `${t.start ?? ""}→${t.finish ?? ""}`
  );
  push(
    "duration",
    durationLabel(live.start_date, live.end_date),
    durationLabel(t.start, t.finish)
  );
  push("progress", live.progress, t.percent);
  push(
    "dependencies",
    liveDepsLabel(live.dependencies ?? [], idToUid),
    importDepsLabel(t)
  );
  push(
    "resources",
    liveResourcesLabel(live.project_id, live.id),
    importResourcesLabel(parsed, t.uid)
  );
  push("wbs", live.wbs_code ?? "", t.wbs || (live.wbs_code ?? ""));
  push(
    "milestone",
    live.milestone ? 1 : 0,
    t.milestone ? 1 : 0
  );
  const liveC =
    live.constraint_type || live.constraint_date
      ? `${live.constraint_type ?? ""}:${live.constraint_date ?? ""}`
      : "";
  const fileC =
    t.constraintType != null || t.constraintDate
      ? `${t.constraintType ?? ""}:${t.constraintDate ?? ""}`
      : "";
  push("constraint", liveC, fileC);
  // Formats without deadlines (CSV, P6) leave ours alone.
  if (t.deadline !== undefined) {
    push("deadline", live.deadline ?? "", t.deadline ?? "");
  }

  const liveNotes = (live.description ?? "").trim();
  const fileNotes = (t.notes ?? "").trim();
  // Only flag notes when the file brings a non-empty different value and live
  // is empty or still an import stub — never treat rich in-app text as a wipe target.
  const liveIsStub =
    !liveNotes || liveNotes.toLowerCase().startsWith("imported from");
  if (fileNotes && liveIsStub && fileNotes !== liveNotes) {
    push("notes", liveNotes || null, fileNotes);
  } else if (fileNotes && !liveIsStub && fileNotes !== liveNotes) {
    // File wants to change notes but live has user text — surface as protected info.
    push("notes", liveNotes, fileNotes);
  }

  return out;
}

function prepareImportTasks(
  parsed: CanonicalSchedule,
  assignOutlineNumbers?: boolean
): CanonicalTask[] {
  const importTasks = parsed.tasks.map((t) => ({ ...t }));
  if (assignOutlineNumbers) {
    const codes = outlineCodesFromLevels(importTasks);
    importTasks.forEach((t, i) => {
      if (!t.wbs.trim()) t.wbs = codes[i] ?? t.wbs;
    });
  }
  return importTasks;
}

export function changeIdFor(
  kind: ScheduleDiffKind,
  keys: { uid?: number | null; liveTaskId?: string | null }
): string {
  if (kind === "added") return `add:${keys.uid ?? "?"}`;
  if (kind === "removed") return `rm:${keys.liveTaskId ?? "?"}`;
  if (kind === "modified") return `mod:${keys.liveTaskId ?? "?"}`;
  return `same:${keys.liveTaskId ?? "?"}`;
}

/**
 * Compare a parsed schedule to live project tasks (match by WBS then import_uid).
 */
export function diffScheduleImport(input: {
  projectId: string;
  parsed: CanonicalSchedule;
  /** When true, invent outline WBS for file rows missing codes (same as apply). */
  assignOutlineNumbers?: boolean;
}): ScheduleImportDiff {
  const live = listTasks(input.projectId);
  const idToUid = new Map(
    live
      .filter((t) => t.import_uid)
      .map((t) => [t.id, String(t.import_uid)])
  );
  const importTasks = prepareImportTasks(
    input.parsed,
    input.assignOutlineNumbers
  );
  const claimed = new Set<string>();
  const changes: ScheduleDiffChange[] = [];
  const matchedLiveIds = new Set<string>();

  for (const t of importTasks) {
    const match = findMatch(live, t, claimed);
    if (!match) {
      changes.push({
        id: changeIdFor("added", { uid: t.uid }),
        kind: "added",
        matchKey: null,
        importUid: t.uid,
        liveTaskId: null,
        wbs: t.wbs || null,
        name: t.name,
        fields: [
          { field: "name", before: null, after: t.name },
          {
            field: "dates",
            before: null,
            after: `${t.start ?? ""}→${t.finish ?? ""}`,
          },
          { field: "progress", before: null, after: t.percent },
        ],
        protection: [],
        skipScheduleUpdate: false,
        blockRemoval: false,
        confirmRemoval: false,
      });
      continue;
    }
    claimed.add(match.id);
    matchedLiveIds.add(match.id);
    const protection = inspectTaskProtection(input.projectId, match);
    const fields = fieldChanges(match, t, input.parsed, idToUid);
    const kind: ScheduleDiffKind = fields.length ? "modified" : "unchanged";
    // notes change against rich live text is informational — still "modified"
    // but skipScheduleUpdate already covers hard locks; notes never wipe live text on apply.
    changes.push({
      id: changeIdFor(kind, { liveTaskId: match.id, uid: t.uid }),
      kind,
      matchKey: matchKeyOf(match, t),
      importUid: t.uid,
      liveTaskId: match.id,
      wbs: t.wbs || match.wbs_code || null,
      name: t.name,
      fields,
      protection: protection.reasons,
      skipScheduleUpdate: protection.skipScheduleUpdate,
      blockRemoval: protection.blockRemoval,
      confirmRemoval: protection.confirmRemoval,
    });
  }

  for (const task of live) {
    if (matchedLiveIds.has(task.id)) continue;
    const protection = inspectTaskProtection(input.projectId, task);
    changes.push({
      id: changeIdFor("removed", { liveTaskId: task.id }),
      kind: "removed",
      matchKey: null,
      importUid: task.import_uid ? Number(task.import_uid) || null : null,
      liveTaskId: task.id,
      wbs: task.wbs_code ?? null,
      name: task.title,
      fields: [{ field: "name", before: task.title, after: null }],
      protection: protection.reasons,
      skipScheduleUpdate: false,
      blockRemoval: protection.blockRemoval,
      confirmRemoval: protection.confirmRemoval,
    });
  }

  const summary = {
    added: changes.filter((c) => c.kind === "added").length,
    removed: changes.filter((c) => c.kind === "removed").length,
    modified: changes.filter((c) => c.kind === "modified").length,
    unchanged: changes.filter((c) => c.kind === "unchanged").length,
    protectedUpdates: changes.filter(
      (c) => c.kind === "modified" && c.skipScheduleUpdate
    ).length,
    removalsNeedingConfirm: changes.filter(
      (c) => c.kind === "removed" && c.confirmRemoval
    ).length,
    removalsBlocked: changes.filter(
      (c) => c.kind === "removed" && c.blockRemoval
    ).length,
  };

  return { projectId: input.projectId, changes, summary };
}
