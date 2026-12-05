import { APP_VERSION } from "@/lib/constants";
import type { Project } from "@/modules/projects/store";
import { jsonBytes, sha256Digest } from "@/modules/schedule/pmtu/checksum";
import { collectScheduleSnapshot } from "@/modules/schedule/pmtu/snapshot";
import {
  PMTU_FORMAT_ID,
  PMTU_FORMAT_VERSION,
  type PmtuManifest,
  type PmtuPackResult,
} from "@/modules/schedule/pmtu/types";
import { zipEntries } from "@/modules/schedule/pmtu/zip-safe";

function safeFilename(project: Project, stamp: string): string {
  const base = (project.code || project.name || "project")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  return `${base || "project"}-${stamp}.pmtu`;
}

/**
 * Build a schedule-only `.pmtu` ZIP (manifest + schedule JSON + files stub).
 * Never includes passwords, tokens, org secrets, or user ids.
 */
export function packPmtuSchedule(project: Project): PmtuPackResult {
  const snap = collectScheduleSnapshot(project);
  const body: Record<string, Uint8Array> = {
    "schedule/project.json": jsonBytes(snap.project),
    "schedule/tasks.json": jsonBytes(snap.tasks),
    "schedule/calendars.json": jsonBytes(snap.calendars),
    "schedule/resources.json": jsonBytes(snap.resources),
    "schedule/assignments.json": jsonBytes(snap.assignments),
    "schedule/baselines.json": jsonBytes(snap.baselines),
    "schedule/views.json": jsonBytes(snap.views),
    "schedule/activity.json": jsonBytes(snap.activity),
    "schedule/handover.json": jsonBytes(snap.handover),
    "notes/meeting-notes.json": jsonBytes(snap.notes),
    "files/index.json": jsonBytes(snap.files),
  };

  const checksums: Record<string, string> = {};
  const contents = ["manifest.json"];
  for (const [path, bytes] of Object.entries(body)) {
    checksums[path] = sha256Digest(bytes);
    contents.push(path);
  }

  const exportedAt = new Date().toISOString();
  const manifest: PmtuManifest = {
    format: PMTU_FORMAT_ID,
    formatVersion: PMTU_FORMAT_VERSION,
    appVersion: APP_VERSION,
    exportedAt,
    projectId: project.id,
    projectCode: project.code || null,
    projectName: project.name,
    mode: "schedule-only",
    contents,
    checksums,
    compatibility: {
      minFormatVersion: PMTU_FORMAT_VERSION,
      maxFormatVersion: PMTU_FORMAT_VERSION,
    },
  };

  const archive = zipEntries({
    "manifest.json": jsonBytes(manifest),
    ...body,
  });

  const stamp = exportedAt.slice(0, 10);
  return {
    bytes: archive,
    filename: safeFilename(project, stamp),
    manifest,
  };
}
