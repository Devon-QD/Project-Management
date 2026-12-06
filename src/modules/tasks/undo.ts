import {
  changeTaskDatesAction,
  deleteTaskAction,
  restoreTaskAction,
  setAssigneeAction,
  setBallInCourtAction,
  updateTaskAction,
} from "@/modules/tasks/actions";
import { applyGridEditsAction, type GridRawOp } from "@/modules/schedule/grid-actions";
import type { Task, TaskDateChangeSource, TaskStatus } from "@/modules/tasks/store";

export const UNDO_LIMIT = 20;

export type DateUndoItem = {
  taskId: string;
  start_date: string | null;
  end_date: string | null;
  /** Part-day times (1.25); absent = leave the task's times. */
  start_time?: string | null;
  end_time?: string | null;
};

export type TaskUndoEntry =
  | {
      kind: "dates";
      label: string;
      source: TaskDateChangeSource;
      items: DateUndoItem[];
    }
  | {
      kind: "status" | "move";
      label: string;
      taskId: string;
      status: TaskStatus;
      progress: number;
    }
  | {
      kind: "assignee";
      label: string;
      taskId: string;
      field: "assignee" | "ball_in_court";
      userId: string | null;
    }
  | {
      kind: "create";
      label: string;
      taskId: string;
    }
  | {
      kind: "delete";
      label: string;
      taskId: string;
    }
  | {
      /** A save in the Gantt table (1.33): the exact edits that reverse it. */
      kind: "grid";
      label: string;
      projectId: string;
      ops: GridRawOp[];
    };

export type UndoInvertResult =
  | {
      ok: true;
      upsert: Task[];
      removeIds: string[];
      message: string;
      /** What puts the change back (grid saves only). */
      redo?: TaskUndoEntry;
    }
  | { ok: false; message: string; upsert?: Task[]; removeIds?: string[] };

function versionOf(taskId: string, versions: Map<string, number>) {
  return versions.get(taskId);
}

/**
 * Reverse one stacked action through the same server actions used to make it,
 * so a refresh still matches.
 */
export async function invertUndo(
  entry: TaskUndoEntry,
  versions: Map<string, number>,
  verb: "Undid" | "Redid" = "Undid"
): Promise<UndoInvertResult> {
  if (entry.kind === "grid") {
    const res = await applyGridEditsAction({ projectId: entry.projectId, ops: entry.ops, reason: verb === "Undid" ? "Undo" : "Redo" });
    if (!res.ok) return { ok: false, message: res.message };
    const removeIds = entry.ops.filter((o) => o.op === "remove").map((o) => o.taskId);
    return {
      ok: true,
      upsert: res.tasks,
      removeIds,
      message: `${verb} ${entry.label}`,
      redo: { kind: "grid", label: entry.label, projectId: entry.projectId, ops: res.undo },
    };
  }
  if (entry.kind === "dates") {
    const upsert: Task[] = [];
    for (const item of [...entry.items].reverse()) {
      const version = versionOf(item.taskId, versions);
      if (version == null) {
        return { ok: false, message: "Could not undo dates — task is gone.", upsert };
      }
      const res = await changeTaskDatesAction({
        taskId: item.taskId,
        version,
        start_date: item.start_date,
        end_date: item.end_date,
        ...(item.start_time !== undefined ? { start_time: item.start_time } : {}),
        ...(item.end_time !== undefined ? { end_time: item.end_time } : {}),
        reason: "Undo",
        source: entry.source,
      });
      if (!res.ok) {
        if (res.task) {
          upsert.push(res.task);
          versions.set(res.task.id, res.task.version);
        }
        return {
          ok: false,
          message: res.message ?? "Could not undo dates.",
          upsert,
        };
      }
      upsert.push(res.task);
      versions.set(res.task.id, res.task.version);
    }
    return { ok: true, upsert, removeIds: [], message: `Undid ${entry.label}` };
  }

  if (entry.kind === "status" || entry.kind === "move") {
    const version = versionOf(entry.taskId, versions);
    if (version == null) {
      return { ok: false, message: "Could not undo — task is gone." };
    }
    const res = await updateTaskAction({
      taskId: entry.taskId,
      version,
      status: entry.status,
      progress: entry.progress,
    });
    if (!res.ok) {
      return {
        ok: false,
        message: res.message ?? "Could not undo status.",
        upsert: res.task ? [res.task] : [],
      };
    }
    return {
      ok: true,
      upsert: [res.task],
      removeIds: [],
      message: `Undid ${entry.label}`,
    };
  }

  if (entry.kind === "assignee") {
    const version = versionOf(entry.taskId, versions);
    if (version == null) {
      return { ok: false, message: "Could not undo — task is gone." };
    }
    const res =
      entry.field === "ball_in_court"
        ? await setBallInCourtAction({
            taskId: entry.taskId,
            version,
            userId: entry.userId,
          })
        : await setAssigneeAction({
            taskId: entry.taskId,
            version,
            userId: entry.userId,
          });
    if (!res.ok) {
      return {
        ok: false,
        message: res.message ?? "Could not undo assignee.",
        upsert: res.task ? [res.task] : [],
      };
    }
    return {
      ok: true,
      upsert: [res.task],
      removeIds: [],
      message: `Undid ${entry.label}`,
    };
  }

  if (entry.kind === "create") {
    const version = versionOf(entry.taskId, versions);
    const res = await deleteTaskAction({
      taskId: entry.taskId,
      version,
    });
    if (!res.ok) {
      return {
        ok: false,
        message: res.message ?? "Could not undo create.",
        upsert: res.task ? [res.task] : [],
      };
    }
    return {
      ok: true,
      upsert: [],
      removeIds: [entry.taskId],
      message: `Undid ${entry.label}`,
    };
  }

  const res = await restoreTaskAction({ taskId: entry.taskId });
  if (!res.ok) {
    return { ok: false, message: res.message ?? "Could not undo delete." };
  }
  return {
    ok: true,
    upsert: [res.task],
    removeIds: [],
    message: `Undid ${entry.label}`,
  };
}

export function pushUndoEntry(
  stack: TaskUndoEntry[],
  entry: TaskUndoEntry,
  limit = UNDO_LIMIT
) {
  const next = [...stack, entry];
  if (next.length <= limit) return next;
  return next.slice(next.length - limit);
}
