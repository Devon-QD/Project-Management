import { randomUUID } from "node:crypto";
import { dismissLinkedNotices } from "@/modules/notifications/dismiss";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";
import { persistGlobal, persistentArray, touch } from "@/lib/persistence/state";

export type DocumentRevision = {
  id: string;
  revision: string;
  file_name: string;
  uploaded_at: string;
  uploaded_by: string;
  notes: string;
  file_id: string | null;
};

export type ProjectDocument = {
  id: string;
  org_id: string;
  project_id: string;
  title: string;
  doc_type: string;
  current_revision: string;
  revisions: DocumentRevision[];
  deleted_at: string | null;
};

const docs: ProjectDocument[] = persistentArray<ProjectDocument>("documents", () => [
  {
    id: "00000000-0000-4000-8000-000000000801",
    org_id: DEMO_ORG_ID,
    project_id: DEMO_PROJECT_ID,
    title: "Jetty structural drawings",
    doc_type: "drawing",
    current_revision: "B",
    revisions: [
      {
        id: randomUUID(),
        revision: "A",
        file_name: "jetty-struct-A.pdf",
        uploaded_at: "2026-01-02T12:00:00Z",
        uploaded_by: "pm",
        notes: "Issued for review",
        file_id: null,
      },
      {
        id: randomUUID(),
        revision: "B",
        file_name: "jetty-struct-B.pdf",
        uploaded_at: "2026-01-08T12:00:00Z",
        uploaded_by: "pm",
        notes: "Updated pile layout",
        file_id: null,
      },
    ],
    deleted_at: null,
  },
]);

export function listDocuments(projectId: string) {
  return docs.filter((d) => d.project_id === projectId && !d.deleted_at);
}

export function getDocument(id: string) {
  return docs.find((d) => d.id === id && !d.deleted_at) ?? null;
}

export function createDocument(input: {
  org_id: string;
  project_id: string;
  title: string;
  doc_type: string;
  file_name: string;
  uploaded_by: string;
  file_id?: string | null;
  notes?: string;
}) {
  const rev: DocumentRevision = {
    id: randomUUID(),
    revision: "A",
    file_name: input.file_name,
    uploaded_at: new Date().toISOString(),
    uploaded_by: input.uploaded_by,
    notes: input.notes || "Initial upload",
    file_id: input.file_id ?? null,
  };
  const row: ProjectDocument = {
    id: randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    title: input.title,
    doc_type: input.doc_type,
    current_revision: "A",
    revisions: [rev],
    deleted_at: null,
  };
  docs.push(row);
  persistGlobal().kick?.();
  return row;
}

export function addRevision(
  docId: string,
  input: {
    file_name: string;
    uploaded_by: string;
    notes?: string;
    file_id?: string | null;
  }
) {
  const doc = getDocument(docId);
  if (!doc) return null;
  const next = String.fromCharCode(
    (doc.current_revision.charCodeAt(0) || 64) + 1
  );
  const rev: DocumentRevision = {
    id: randomUUID(),
    revision: next,
    file_name: input.file_name,
    uploaded_at: new Date().toISOString(),
    uploaded_by: input.uploaded_by,
    notes: input.notes ?? "",
    file_id: input.file_id ?? null,
  };
  doc.revisions.push(rev);
  doc.current_revision = next;
  persistGlobal().kick?.();
  return doc;
}

export function softDeleteDocument(id: string) {
  const doc = getDocument(id);
  if (!doc) return null;
  doc.deleted_at = new Date().toISOString();
  persistGlobal().kick?.();
  dismissLinkedNotices({ entityType: "document", entityId: id });
  return doc;
}

export function listDeletedDocuments(projectId: string) {
  return docs.filter((d) => d.project_id === projectId && d.deleted_at);
}

export function restoreDocument(id: string) {
  const doc = docs.find((d) => d.id === id);
  if (!doc) return null;
  doc.deleted_at = null;
  touch("documents");
  return doc;
}

export type DocumentTaskLink = {
  id: string;
  document_id: string;
  task_id: string;
};

const documentTaskLinks: DocumentTaskLink[] = persistentArray<DocumentTaskLink>(
  "document_task_links",
  () => []
);

export function listDocumentTaskLinks(documentId: string) {
  return documentTaskLinks.filter((l) => l.document_id === documentId);
}

export function listDrawings(projectId: string) {
  return listDocuments(projectId).filter((d) =>
    /drawing|dwg|plan/i.test(d.doc_type || d.title)
  );
}

export function isRevisionCurrent(doc: ProjectDocument, revision: string) {
  return doc.current_revision === revision;
}

export function linkDocumentTask(documentId: string, taskId: string) {
  if (
    documentTaskLinks.some(
      (l) => l.document_id === documentId && l.task_id === taskId
    )
  ) {
    return documentTaskLinks.find(
      (l) => l.document_id === documentId && l.task_id === taskId
    )!;
  }
  const row: DocumentTaskLink = {
    id: randomUUID(),
    document_id: documentId,
    task_id: taskId,
  };
  documentTaskLinks.push(row);
  persistGlobal().kick?.();
  return row;
}

export function unlinkDocumentTask(documentId: string, taskId: string) {
  const idx = documentTaskLinks.findIndex(
    (l) => l.document_id === documentId && l.task_id === taskId
  );
  if (idx < 0) return null;
  const [row] = documentTaskLinks.splice(idx, 1);
  persistGlobal().kick?.();
  return row ?? null;
}

export function taskIdsForDocument(documentId: string) {
  return listDocumentTaskLinks(documentId).map((l) => l.task_id);
}

export function documentsForTask(projectId: string, taskId: string) {
  const ids = new Set(
    documentTaskLinks.filter((l) => l.task_id === taskId).map((l) => l.document_id)
  );
  return listDocuments(projectId).filter((d) => ids.has(d.id));
}
