"use server";

import { z } from "zod";

import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { logAudit } from "@/lib/audit/log";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import {
  addRevision,
  createDocument,
  getDocument,
  listDocuments,
} from "@/modules/documents/store";

export async function listDocumentsAction(projectId?: string) {
  const session = await requireSession();
  await requirePermission(session, "documents.view");
  ensureDemoSeed();
  return listDocuments(projectId ?? DEMO_PROJECT_ID);
}

export async function createDocumentAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "documents.create");
  ensureDemoSeed();
  const parsed = z
    .object({
      title: z.string().min(1),
      doc_type: z.string().min(1),
      file_name: z.string().min(1),
    })
    .safeParse({
      title: String(formData.get("title") ?? ""),
      doc_type: String(formData.get("doc_type") ?? "drawing"),
      file_name: String(formData.get("file_name") ?? "upload.pdf"),
    });
  if (!parsed.success) return { ok: false as const, error: "Invalid" };
  const doc = createDocument({
    org_id: session.org_id,
    project_id: DEMO_PROJECT_ID,
    uploaded_by: session.full_name,
    ...parsed.data,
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
  return { ok: true as const, doc };
}

export async function addRevisionAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "documents.edit");
  const id = String(formData.get("document_id") ?? "");
  const file_name = String(formData.get("file_name") ?? "rev.pdf");
  const doc = addRevision(id, {
    file_name,
    uploaded_by: session.full_name,
    notes: String(formData.get("notes") ?? ""),
  });
  if (!doc) return { ok: false as const, error: "not_found" };
  return { ok: true as const, doc };
}

export async function getDocumentAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "documents.view");
  return getDocument(id);
}
