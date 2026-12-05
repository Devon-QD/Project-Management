"use server";

import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import type { SessionPayload } from "@/lib/auth/session";
import { emitEvent } from "@/lib/events/emit";
import { mentionsToPlain } from "@/lib/mentions/tokens";
import { requirePermission } from "@/lib/permissions/check";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { requireSession } from "@/modules/auth/actions";
import {
  CHANGE_AUDIT_ACTION,
  HANDOVER_BODY_MAX,
  HANDOVER_CHANGES,
  changeAllowed,
  cleanHandoverBody,
  handoverState,
  type HandoverSnapshot,
} from "@/modules/handover/model";
import {
  HANDOVER_COLLECTIONS,
  handoverAccessFor,
  loadHandoverSnapshot,
  snapshotFor,
} from "@/modules/handover/server";
import {
  changeHandoverNote,
  createHandoverNote,
  getHandoverNote,
  markHandoverSeen,
  setHandoverCollapsed,
} from "@/modules/handover/store";
import { processMentions } from "@/modules/mentions/service";
import { getProject } from "@/modules/projects/store";
import { getTask, listTasks } from "@/modules/tasks/store";

type Fail = {
  ok: false;
  error: "invalid" | "not_found" | "permission";
  message: string;
};

const WRITE_DENIED =
  "You can read the handover notes but not change them. People who can edit the schedule or the project can.";

function projectFor(session: SessionPayload, projectId: string) {
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id) return null;
  return project;
}

/** Log the refusal like requirePermission does, without throwing at the card. */
async function denied(
  session: SessionPayload,
  projectId: string,
  noteId?: string
): Promise<Fail> {
  await requirePermission(session, "schedule.edit", {
    projectId,
    entityType: "project_handover_note",
    entityId: noteId ?? null,
  }).catch(() => undefined);
  return { ok: false, error: "permission", message: WRITE_DENIED };
}

const notFound = (message = "Project not found."): Fail => ({
  ok: false,
  error: "not_found",
  message,
});

/** The card's notes and this person's card state; null = cannot read. */
export async function getHandoverAction(
  projectId: string
): Promise<HandoverSnapshot | null> {
  const session = await requireSession();
  if (!projectFor(session, String(projectId ?? ""))) return null;
  return loadHandoverSnapshot(session, projectId);
}

const addSchema = z.object({
  projectId: z.string().min(1).max(80),
  body: z
    .string()
    .transform(cleanHandoverBody)
    .pipe(
      z
        .string()
        .min(1, "Write the note first.")
        .max(
          HANDOVER_BODY_MAX,
          `Keep the note to ${HANDOVER_BODY_MAX} characters.`
        )
    ),
  taskId: z.string().min(1).max(80).nullable().optional(),
});

/** Leave a note for whoever comes in next (optionally about one task). */
export async function addHandoverNoteAction(
  input: z.input<typeof addSchema>
): Promise<{ ok: true; snapshot: HandoverSnapshot; noteId: string } | Fail> {
  const session = await requireSession();
  const parsed = addSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "invalid",
      message: parsed.error.issues[0]?.message ?? "Check the note.",
    };
  }
  const { projectId, body, taskId } = parsed.data;
  await reloadSqlCollections(
    new Set([...HANDOVER_COLLECTIONS, "tasks", "project_members"]),
    { force: true }
  );
  const project = projectFor(session, projectId);
  if (!project) return notFound();
  const access = handoverAccessFor(session, projectId);
  if (!access.read) return notFound();
  if (!access.write) return denied(session, projectId);

  let task_id: string | null = null;
  if (taskId) {
    const task = getTask(taskId);
    if (!task || task.project_id !== projectId) {
      return {
        ok: false,
        error: "invalid",
        message: "That task is not on this project any more.",
      };
    }
    task_id = task.id;
  }

  const note = createHandoverNote({
    org_id: project.org_id,
    project_id: projectId,
    body,
    task_id,
    author: { id: session.sub, name: session.full_name },
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "project_handover_note",
    entity_id: note.id,
    entity_label: project.name,
    project_id: projectId,
    after_data: { body: note.body, task_id: note.task_id },
  });
  await processMentions({
    session,
    source_type: "handover_note",
    source_id: note.id,
    source_label: project.name,
    text: note.body,
    project_id: projectId,
    parent_type: "project",
    parent_id: projectId,
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "project.handover_note_added",
    entity_type: "project",
    entity_id: projectId,
    project_id: projectId,
    payload: {
      note_id: note.id,
      task_id: note.task_id,
      excerpt: mentionsToPlain(note.body).slice(0, 120),
    },
  });
  // Your own note is not news to you.
  markHandoverSeen(
    { org_id: project.org_id, project_id: projectId, user_id: session.sub },
    note.created_at
  );
  await flushPersistence(null);
  return {
    ok: true,
    snapshot: snapshotFor(session, projectId, access),
    noteId: note.id,
  };
}

const changeSchema = z.object({
  noteId: z.string().min(1).max(80),
  change: z.enum(HANDOVER_CHANGES),
});

/** Mark done, reopen, archive or restore a note. */
export async function changeHandoverNoteAction(
  input: z.input<typeof changeSchema>
): Promise<{ ok: true; snapshot: HandoverSnapshot } | Fail> {
  const session = await requireSession();
  const parsed = changeSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "invalid", message: "Invalid change." };
  }
  const { noteId, change } = parsed.data;
  await reloadSqlCollections(
    new Set([...HANDOVER_COLLECTIONS, "project_members"]),
    { force: true }
  );
  const existing = getHandoverNote(noteId);
  if (!existing || !projectFor(session, existing.project_id)) {
    return notFound("That note is no longer there.");
  }
  const projectId = existing.project_id;
  const access = handoverAccessFor(session, projectId);
  if (!access.read) return notFound("That note is no longer there.");
  if (!access.write) return denied(session, projectId, noteId);

  const state = handoverState(existing);
  if (!changeAllowed(state, change)) {
    // Someone else got there first: show them the card as it is now.
    return { ok: true, snapshot: snapshotFor(session, projectId, access) };
  }
  const res = changeHandoverNote(noteId, change, {
    id: session.sub,
    name: session.full_name,
  });
  if (!res) return notFound("That note is no longer there.");
  if (res.changed) {
    const fields =
      change === "done" || change === "reopen"
        ? ["done_at", "done_by", "done_by_name"]
        : ["archived_at", "archived_by", "archived_by_name"];
    await logAudit({
      session,
      org_id: session.org_id,
      action: CHANGE_AUDIT_ACTION[change],
      entity_type: "project_handover_note",
      entity_id: noteId,
      entity_label: getProject(projectId)?.name ?? null,
      project_id: projectId,
      before_data: { state },
      after_data: { state: handoverState(res.note) },
      changed_fields: [...fields, "updated_at"],
    });
    await emitEvent({
      session,
      org_id: session.org_id,
      event_key: `project.handover_note_${CHANGE_AUDIT_ACTION[change]}`,
      entity_type: "project",
      entity_id: projectId,
      project_id: projectId,
      payload: { note_id: noteId },
    });
    await flushPersistence(null);
  }
  return { ok: true, snapshot: snapshotFor(session, projectId, access) };
}

const prefSchema = z.object({
  projectId: z.string().min(1).max(80),
  collapsed: z.boolean(),
});

/**
 * Remember the card open or shut for this person on this project. Opening
 * it also counts as looking at the notes.
 */
export async function setHandoverCollapsedAction(
  input: z.input<typeof prefSchema>
): Promise<{ ok: true; lastSeenAt: string | null } | Fail> {
  const session = await requireSession();
  const parsed = prefSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: "invalid", message: "Invalid." };
  const { projectId, collapsed } = parsed.data;
  const project = projectFor(session, projectId);
  if (!project) return notFound();
  if (!handoverAccessFor(session, projectId).read) return notFound();
  await reloadSqlCollections(new Set(["project_handover_reads"]));
  const who = {
    org_id: project.org_id,
    project_id: projectId,
    user_id: session.sub,
  };
  const res = setHandoverCollapsed(who, collapsed);
  const seen = collapsed ? null : markHandoverSeen(who);
  if (res.changed || seen?.changed) await flushPersistence(null);
  return { ok: true, lastSeenAt: (seen?.read ?? res.read).last_seen_at };
}

/** The notes were on screen: nothing older than now is new to this person. */
export async function markHandoverSeenAction(
  projectId: string
): Promise<{ ok: true; lastSeenAt: string | null } | Fail> {
  const session = await requireSession();
  const project = projectFor(session, String(projectId ?? ""));
  if (!project) return notFound();
  if (!handoverAccessFor(session, projectId).read) return notFound();
  await reloadSqlCollections(new Set(["project_handover_reads"]));
  const res = markHandoverSeen({
    org_id: project.org_id,
    project_id: projectId,
    user_id: session.sub,
  });
  if (res.changed) await flushPersistence(null);
  return { ok: true, lastSeenAt: res.read.last_seen_at };
}

export type HandoverTaskOption = {
  id: string;
  title: string;
  wbs: string | null;
};

const TASK_OPTIONS_LIMIT = 30;

/** Task picker: tasks on the project matching the text (WBS order). */
export async function handoverTaskOptionsAction(input: {
  projectId: string;
  query?: string;
}): Promise<HandoverTaskOption[]> {
  const session = await requireSession();
  const projectId = String(input?.projectId ?? "");
  if (!projectFor(session, projectId)) return [];
  if (!handoverAccessFor(session, projectId).write) return [];
  const q = String(input?.query ?? "")
    .trim()
    .toLowerCase()
    .slice(0, 80);
  const words = q.split(/\s+/).filter(Boolean);
  return listTasks(projectId)
    .filter((t) => {
      if (!words.length) return true;
      const hay = `${t.wbs_code ?? ""} ${t.title}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort(
      (a, b) =>
        (a.wbs_code ?? "~").localeCompare(b.wbs_code ?? "~", undefined, {
          numeric: true,
        }) || a.title.localeCompare(b.title)
    )
    .slice(0, TASK_OPTIONS_LIMIT)
    .map((t) => ({ id: t.id, title: t.title, wbs: t.wbs_code ?? null }));
}
