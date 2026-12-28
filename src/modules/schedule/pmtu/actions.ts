"use server";

import { revalidatePath } from "next/cache";

import { logAudit } from "@/lib/audit/log";
import { commitLiveProject } from "@/lib/live/resolve-project";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { SampleQaProjectError } from "@/lib/persistence/state";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { getProject } from "@/modules/projects/store";
import { projectForSession } from "@/modules/projects/resolve";
import { REPLACE_CONFIRM_TEXT } from "@/modules/schedule/import/types";
import { packPmtuSchedule } from "@/modules/schedule/pmtu/pack";
import {
  requireScheduleExport,
  requireScheduleImport,
} from "@/modules/schedule/pmtu/permissions";
import { restorePmtuPackage } from "@/modules/schedule/pmtu/restore";
import { MAX_PMTU_BYTES } from "@/modules/schedule/pmtu/types";
import { commitBeforeReply } from "@/lib/persistence/request";

function b64ToBytes(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, "base64"));
}

function bytesToB64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

export async function exportPmtuPackageAction(projectId: string) {
  const session = await requireSession();
  await requireScheduleExport(session, { projectId });
  const project = getProject(projectId);
  if (!project || project.org_id !== session.org_id) {
    return { ok: false as const, error: "Project not found." };
  }
  try {
    await reloadSqlCollections(
      new Set([
        "schedule_views",
        "task_comments",
        "task_status_updates",
        "input_requests",
        "project_handover_notes",
        "meeting_notes",
        "meeting_note_task_links",
        "task_segments",
      ])
    );
    const packed = packPmtuSchedule(project);
    await logAudit({
      session,
      org_id: session.org_id,
      action: "schedule.pmtu_export",
      entity_type: "project",
      entity_id: project.id,
      entity_label: packed.filename,
      project_id: project.id,
      after_data: {
        formatVersion: packed.manifest.formatVersion,
        mode: packed.manifest.mode,
        bytes: packed.bytes.byteLength,
      },
    });
    await commitBeforeReply(session);
    return {
      ok: true as const,
      filename: packed.filename,
      payloadB64: bytesToB64(packed.bytes),
      formatVersion: packed.manifest.formatVersion,
      mode: packed.manifest.mode,
    };
  } catch (err) {
    return {
      ok: false as const,
      error: (err as Error).message || "Export failed.",
    };
  }
  await commitBeforeReply(session);
}

export async function restorePmtuPackageAction(input: {
  payloadB64: string;
  filename?: string;
  mode: "create" | "update";
  projectId?: string;
  replaceConfirm?: string;
}) {
  const session = await requireSession();
  const filename = (input.filename || "restore.pmtu").slice(0, 180);

  if (input.mode === "create") {
    await requirePermission(session, "projects.create");
    await requireScheduleImport(session);
  } else {
    if (!input.projectId) {
      return { ok: false as const, error: "projectId is required for update." };
    }
    const project = projectForSession(session, input.projectId);
    if (!project) {
      return { ok: false as const, error: "Project not found." };
    }
    await requireScheduleImport(session, { projectId: input.projectId });
    if (input.replaceConfirm !== REPLACE_CONFIRM_TEXT) {
      return {
        ok: false as const,
        error: `Type ${REPLACE_CONFIRM_TEXT} to restore into this project.`,
      };
    }
  }

  let archive: Uint8Array;
  try {
    archive = b64ToBytes(input.payloadB64);
  } catch {
    return { ok: false as const, error: "Invalid package payload." };
  }
  if (archive.byteLength === 0) {
    return { ok: false as const, error: "Empty package." };
  }
  if (archive.byteLength > MAX_PMTU_BYTES) {
    return {
      ok: false as const,
      error: `Package exceeds ${MAX_PMTU_BYTES / 1024 / 1024} MB limit.`,
    };
  }

  try {
    // Update restores match saved views by name, handover notes by text
    // and time, and meeting notes by id: start from the stored lists.
    await reloadSqlCollections(
      new Set([
        "schedule_views",
        "project_handover_notes",
        "meeting_notes",
        "meeting_note_task_links",
      ])
    );
    const res = restorePmtuPackage({
      archive,
      org_id: session.org_id,
      actor: { id: session.sub, name: session.full_name },
      mode: input.mode,
      projectId: input.projectId,
      replaceConfirm: input.replaceConfirm,
      filename,
    });
    await logAudit({
      session,
      org_id: session.org_id,
      action:
        input.mode === "create"
          ? "schedule.pmtu_restore_create"
          : "schedule.pmtu_restore_update",
      entity_type: "project",
      entity_id: res.project.id,
      entity_label: filename,
      project_id: res.project.id,
      after_data: {
        created: res.created,
        replaced: res.replaced,
        calendars: res.calendars,
        resources: res.resources,
        assignments: res.assignments,
        baselines: res.baselines,
        views: res.views,
        comments: res.comments,
        status_updates: res.statusUpdates,
        risk_episodes: res.riskEpisodes,
        input_requests: res.inputRequests,
        handover_notes: res.handoverNotes,
        notes: res.notes,
        warnings: res.warnings.slice(0, 20),
      },
    });
    revalidatePath(`/projects/${res.project.id}/schedule`);
    revalidatePath("/projects");
    if (input.mode === "create") {
      if (!(await commitLiveProject(res.project.id))) {
        return {
          ok: false as const,
          error:
            "Project was restored but not yet visible in the database. Open Projects and try again.",
        };
      }
    } else {
      await flushPersistence(null);
    }
    return {
      ok: true as const,
      project: { id: res.project.id, name: res.project.name, code: res.project.code },
      created: res.created,
      replaced: res.replaced,
      calendars: res.calendars,
      resources: res.resources,
      assignments: res.assignments,
      baselines: res.baselines,
      views: res.views,
      comments: res.comments,
      statusUpdates: res.statusUpdates,
      riskEpisodes: res.riskEpisodes,
      inputRequests: res.inputRequests,
      handoverNotes: res.handoverNotes,
      notes: res.notes,
      warnings: res.warnings,
    };
  } catch (err) {
    if (err instanceof SampleQaProjectError) {
      return { ok: false as const, error: err.message };
    }
    return {
      ok: false as const,
      error: (err as Error).message || "Restore failed.",
    };
  }
}
