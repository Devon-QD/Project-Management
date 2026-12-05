/**
 * Server helpers for handover notes (no "server-only" marker so the action
 * tests can load it; it reads permissions and the persistence layer, so a
 * client import fails the build anyway).
 */
import type { SessionPayload } from "@/lib/auth/session";
import { hasPermission } from "@/lib/permissions/check";
import { canViewProject, canWriteProject } from "@/lib/permissions/project-acl";
import { reloadSqlCollections } from "@/lib/persistence/sync";
import {
  defaultCollapsed,
  handoverAccess,
  handoverState,
  type HandoverAccess,
  type HandoverNote,
  type HandoverNoteView,
  type HandoverSnapshot,
} from "@/modules/handover/model";
import {
  getHandoverRead,
  listProjectHandoverNotes,
} from "@/modules/handover/store";
import { getTask } from "@/modules/tasks/store";

/** Collections the card reads (SQL is the source of truth). */
export const HANDOVER_COLLECTIONS = [
  "project_handover_notes",
  "project_handover_reads",
] as const;

/** Archived notes the card can show (newest first); older ones stay in SQL. */
export const HANDOVER_ARCHIVED_SHOWN = 50;

export function handoverAccessFor(
  session: SessionPayload,
  projectId: string
): HandoverAccess {
  const canView =
    canViewProject(session, projectId) &&
    hasPermission(session, "projects.view", { projectId });
  return handoverAccess({
    canView,
    canWriteProject: canView && canWriteProject(session, projectId),
    editsSchedule: hasPermission(session, "schedule.edit", { projectId }),
    editsProject: hasPermission(session, "projects.edit", { projectId }),
  });
}

/** The note plus its state and the title of its task (if still live). */
export function handoverNoteView(note: HandoverNote): HandoverNoteView {
  const task = note.task_id ? getTask(note.task_id) : null;
  return {
    ...note,
    state: handoverState(note),
    task_title: task && task.project_id === note.project_id ? task.title : null,
  };
}

export function projectHandoverViews(projectId: string): HandoverNoteView[] {
  let archived = 0;
  const out: HandoverNoteView[] = [];
  for (const note of listProjectHandoverNotes(projectId)) {
    if (handoverState(note) === "archived") {
      archived += 1;
      if (archived > HANDOVER_ARCHIVED_SHOWN) continue;
    }
    out.push(handoverNoteView(note));
  }
  return out;
}

/** What the card needs for this person, or null when they cannot read it. */
export async function loadHandoverSnapshot(
  session: SessionPayload,
  projectId: string,
  opts?: { reload?: boolean }
): Promise<HandoverSnapshot | null> {
  if (opts?.reload !== false) {
    await reloadSqlCollections(new Set(HANDOVER_COLLECTIONS));
  }
  const access = handoverAccessFor(session, projectId);
  if (!access.read) return null;
  return snapshotFor(session, projectId, access);
}

export function snapshotFor(
  session: SessionPayload,
  projectId: string,
  access: HandoverAccess
): HandoverSnapshot {
  const notes = projectHandoverViews(projectId);
  const read = getHandoverRead(projectId, session.sub);
  const open = notes.filter((n) => n.state === "open").length;
  return {
    projectId,
    notes,
    collapsed: defaultCollapsed(read?.collapsed, open),
    lastSeenAt: read?.last_seen_at ?? null,
    canWrite: access.write,
  };
}
