import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { dataDir } from "@/lib/persistence/db";
import { isPersistenceActive, persistentArray, touch } from "@/lib/persistence/state";

/**
 * Uploaded binaries. Metadata lives in `file_objects`; bytes live on disk at
 * `<data dir>/files/<sha256[0..2]>/<id>` (never in the in-memory cache).
 * `npm run db:backup` copies the files dir next to the DB snapshot.
 */
export type FilePurpose =
  | "document_revision"
  | "site_photo"
  | "import"
  | "other";

export type FileObject = {
  id: string;
  org_id: string;
  project_id: string | null;
  purpose: FilePurpose;
  filename: string;
  mime: string;
  size_bytes: number;
  sha256: string;
  storage_key: string;
  uploaded_by: string | null;
  uploaded_at: string;
};

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const files: FileObject[] = persistentArray<FileObject>("file_objects", () => []);

export function filesRoot() {
  return isPersistenceActive()
    ? path.join(dataDir(), "files")
    : path.join(os.tmpdir(), `pm-tu-files-${process.pid}`);
}

function safeName(name: string) {
  const base = path.basename(name || "upload").replace(/[^\w.\- ()]+/g, "_");
  return base.slice(0, 180) || "upload";
}

export function isUpload(v: FormDataEntryValue | null): v is File {
  return (
    typeof v === "object" &&
    v !== null &&
    typeof (v as File).arrayBuffer === "function" &&
    (v as File).size > 0
  );
}

export async function saveUpload(
  file: File,
  meta: {
    org_id: string;
    project_id: string | null;
    purpose: FilePurpose;
    uploaded_by: string | null;
  }
): Promise<FileObject> {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error(`File is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`);
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const id = randomUUID();
  const storage_key = `${sha256.slice(0, 2)}/${id}`;
  const full = path.join(filesRoot(), storage_key);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, bytes, { flag: "wx" });
  const row: FileObject = {
    id,
    org_id: meta.org_id,
    project_id: meta.project_id,
    purpose: meta.purpose,
    filename: safeName(file.name),
    mime: file.type || "application/octet-stream",
    size_bytes: bytes.length,
    sha256,
    storage_key,
    uploaded_by: meta.uploaded_by,
    uploaded_at: new Date().toISOString(),
  };
  files.push(row);
  touch("file_objects");
  return row;
}

export function saveBuffer(
  bytes: Uint8Array,
  meta: {
    org_id: string;
    project_id: string | null;
    purpose: FilePurpose;
    filename: string;
    mime: string;
    uploaded_by: string | null;
  }
): FileObject {
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error(`File is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`);
  }
  const buf = Buffer.from(bytes);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const id = randomUUID();
  const storage_key = `${sha256.slice(0, 2)}/${id}`;
  const full = path.join(filesRoot(), storage_key);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, buf, { flag: "wx" });
  const row: FileObject = {
    id,
    org_id: meta.org_id,
    project_id: meta.project_id,
    purpose: meta.purpose,
    filename: safeName(meta.filename),
    mime: meta.mime,
    size_bytes: buf.length,
    sha256,
    storage_key,
    uploaded_by: meta.uploaded_by,
    uploaded_at: new Date().toISOString(),
  };
  files.push(row);
  touch("file_objects");
  return row;
}

export function getFileObject(id: string) {
  return files.find((f) => f.id === id) ?? null;
}

export function readFileBytes(file: FileObject): Buffer | null {
  const full = path.join(filesRoot(), file.storage_key);
  if (!full.startsWith(filesRoot())) return null;
  try {
    return fs.readFileSync(full);
  } catch {
    return null;
  }
}

export function fileUrl(id: string, opts?: { download?: boolean }) {
  return `/api/files/${id}${opts?.download ? "?download=1" : ""}`;
}

export function isImageMime(mime: string | null | undefined) {
  return Boolean(mime && /^image\/(png|jpe?g|gif|webp|svg\+xml|heic|heif)$/i.test(mime));
}
