"use server";

import { z } from "zod";

import { ensureDemoSeed } from "@/lib/demo/seed";
import { logAudit } from "@/lib/audit/log";
import { requirePermission } from "@/lib/permissions/check";
import { isUpload, saveUpload } from "@/lib/files/store";
import { requireSession } from "@/modules/auth/actions";
import { projectForSession } from "@/modules/projects/resolve";
import {
  addRevision,
  createDocument,
  getDocument,
  linkDocumentTask,
  listDocumentTaskLinks,
  listDocuments,
  unlinkDocumentTask,
} from "@/modules/documents/store";
import { getTask, listTasks } from "@/modules/tasks/store";
import { commitBeforeReply } from "@/lib/persistence/request";

export async function listDocumentsAction(projectId?: string) {
  const session = await requireSession();
  await requirePermission(session, "documents.view", { projectId: projectId });
  ensureDemoSeed();
  if (!projectId) return [];
  return listDocuments(projectId);
}

export async function createDocumentAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "documents.create");
  ensureDemoSeed();
  const project = projectForSession(session, formData.get("project_id"));
  if (!project) return { ok: false as const, error: "Choose a valid project." };
  const upload = formData.get("file");
  const parsed = z
    .object({
      title: z.string().trim().min(1),
      doc_type: z.string().trim().min(1),
      notes: z.string().max(2000),
    })
    .safeParse({
      title: String(formData.get("title") ?? ""),
      doc_type: String(formData.get("doc_type") ?? "drawing"),
      notes: String(formData.get("notes") ?? ""),
    });
  if (!parsed.success) return { ok: false as const, error: "Enter a title and type." };
  if (!isUpload(upload)) return { ok: false as const, error: "Choose a file to upload." };
  let file;
  try {
    file = await saveUpload(upload, {
      org_id: session.org_id,
      project_id: project.id,
      purpose: "document_revision",
      uploaded_by: session.sub,
    });
  } catch (err) {
    return { ok: false as const, error: (err as Error).message };
  }
  const doc = createDocument({
    org_id: session.org_id,
    project_id: project.id,
    uploaded_by: session.full_name,
    title: parsed.data.title,
    doc_type: parsed.data.doc_type,
    file_name: file.filename,
    file_id: file.id,
    notes: parsed.data.notes,
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "document",
    entity_id: doc.id,
    entity_label: doc.title,
    project_id: doc.project_id,
  });
  await commitBeforeReply(session);
  return { ok: true as const, doc };
}

export async function addRevisionAction(formData: FormData) {
  const session = await requireSession();
  const id = String(formData.get("document_id") ?? "");
  const existing = getDocument(id);
  await requirePermission(session, "documents.edit", { projectId: existing?.project_id });
  if (!existing || existing.org_id !== session.org_id)
    return { ok: false as const, error: "not_found" };
  const upload = formData.get("file");
  if (!isUpload(upload)) return { ok: false as const, error: "Choose a file to upload." };
  let file;
  try {
    file = await saveUpload(upload, {
      org_id: session.org_id,
      project_id: existing.project_id,
      purpose: "document_revision",
      uploaded_by: session.sub,
    });
  } catch (err) {
    return { ok: false as const, error: (err as Error).message };
  }
  const doc = addRevision(id, {
    file_name: file.filename,
    file_id: file.id,
    uploaded_by: session.full_name,
    notes: String(formData.get("notes") ?? "").slice(0, 2000),
  });
  if (!doc) return { ok: false as const, error: "not_found" };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "revision_added",
    entity_type: "document",
    entity_id: doc.id,
    entity_label: `${doc.title} rev ${doc.current_revision}`,
    project_id: doc.project_id,
  });
  await commitBeforeReply(session);
  return { ok: true as const, doc };
}

export async function getDocumentAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "documents.view", { projectId: getDocument(id)?.project_id });
  return getDocument(id);
}

export async function listDocumentLinksAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "documents.view", { projectId: projectId });
  ensureDemoSeed();
  const docs = listDocuments(projectId);
  const tasks = listTasks(projectId).map((t) => ({
    id: t.id,
    title: t.title,
    wbs_code: t.wbs_code ?? null,
  }));
  const links = docs.flatMap((d) =>
    listDocumentTaskLinks(d.id).map((l) => ({
      document_id: d.id,
      task_id: l.task_id,
    }))
  );
  return { tasks, links };
}

export async function linkDrawingTaskAction(formData: FormData) {
  const session = await requireSession();
  const documentId = String(formData.get("document_id") ?? "").trim();
  await requirePermission(session, "documents.edit", { projectId: getDocument(documentId)?.project_id });
  const taskId = String(formData.get("task_id") ?? "").trim();
  const doc = getDocument(documentId);
  const task = getTask(taskId);
  if (!doc || !task || doc.project_id !== task.project_id) {
    return { ok: false as const, error: "Choose a drawing and a task on this project." };
  }
  const link = linkDocumentTask(documentId, taskId);
  return { ok: true as const, link };
}

export async function unlinkDrawingTaskAction(formData: FormData) {
  const session = await requireSession();
  const documentId = String(formData.get("document_id") ?? "").trim();
  await requirePermission(session, "documents.edit", { projectId: getDocument(documentId)?.project_id });
  const taskId = String(formData.get("task_id") ?? "").trim();
  unlinkDocumentTask(documentId, taskId);
  return { ok: true as const };
}
