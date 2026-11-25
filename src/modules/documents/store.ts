import { randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";

export type DocumentRevision = {
  id: string;
  revision: string;
  file_name: string;
  uploaded_at: string;
  uploaded_by: string;
  notes: string;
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

const docs: ProjectDocument[] = [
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
      },
      {
        id: randomUUID(),
        revision: "B",
        file_name: "jetty-struct-B.pdf",
        uploaded_at: "2026-01-08T12:00:00Z",
        uploaded_by: "pm",
        notes: "Updated pile layout",
      },
    ],
    deleted_at: null,
  },
];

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
}) {
  const rev: DocumentRevision = {
    id: randomUUID(),
    revision: "A",
    file_name: input.file_name,
    uploaded_at: new Date().toISOString(),
    uploaded_by: input.uploaded_by,
    notes: "Initial upload",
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
  return row;
}

export function addRevision(
  docId: string,
  input: { file_name: string; uploaded_by: string; notes?: string }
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
  };
  doc.revisions.push(rev);
  doc.current_revision = next;
  return doc;
}

export function softDeleteDocument(id: string) {
  const doc = getDocument(id);
  if (!doc) return null;
  doc.deleted_at = new Date().toISOString();
  return doc;
}

export function listDeletedDocuments(projectId: string) {
  return docs.filter((d) => d.project_id === projectId && d.deleted_at);
}

export function restoreDocument(id: string) {
  const doc = docs.find((d) => d.id === id);
  if (!doc) return null;
  doc.deleted_at = null;
  return doc;
}
