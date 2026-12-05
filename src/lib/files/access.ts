import type { SessionPayload } from "@/lib/auth/session";
import type { FileObject } from "@/lib/files/store";
import { hasPermission } from "@/lib/permissions/check";
import { canViewProject } from "@/lib/permissions/project-acl";
import { previewKind } from "@/lib/files/preview-kind";

/**
 * Who may open an uploaded file, and how it is served (1.14.0).
 *
 * Previews (PDF in the browser's viewer, raster images) are served inline
 * and only to this site: frame-ancestors 'self' + X-Frame-Options
 * SAMEORIGIN, Cross-Origin-Resource-Policy same-origin. Everything else is
 * a download in a sandboxed, unframeable response. SVG is never inline (it
 * can carry script).
 */

/** The permission that opens a file, by what it was uploaded for. */
export const FILE_PURPOSE_PERMISSION: Record<FileObject["purpose"], string> = {
  document_revision: "documents.view",
  site_photo: "projects.view",
  import: "projects.edit",
  other: "projects.view",
};

export { previewKind, type FilePreviewKind } from "@/lib/files/preview-kind";

export type FileAccess =
  | { ok: true }
  | { ok: false; status: 401 | 403 | 404 };

/**
 * Not found (rather than forbidden) for files in another organisation or on
 * a project the person cannot open, so ids do not leak.
 */
export function fileAccess(
  session: SessionPayload | null | undefined,
  file: FileObject | null
): FileAccess {
  if (!session || (session.mfa_required && !session.mfa_ok)) {
    return { ok: false, status: 401 };
  }
  if (!file || file.org_id !== session.org_id) return { ok: false, status: 404 };
  if (file.project_id && !canViewProject(session, file.project_id)) {
    return { ok: false, status: 404 };
  }
  const key = FILE_PURPOSE_PERMISSION[file.purpose] ?? "projects.view";
  const allowed = file.project_id
    ? hasPermission(session, key, { projectId: file.project_id })
    : hasPermission(session, key);
  return allowed ? { ok: true } : { ok: false, status: 403 };
}

function dispositionName(filename: string) {
  const ascii = filename.replace(/[^\x20-\x7e]+/g, "_").replace(/["\\]/g, "");
  return `filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

/** Response headers for a file; previews inline, the rest as downloads. */
export function fileResponseHeaders(
  file: Pick<FileObject, "filename" | "mime" | "sha256">,
  opts: { download?: boolean; length: number }
): Record<string, string> {
  const kind = previewKind(file.mime);
  const inline = !opts.download && kind !== null;
  const common: Record<string, string> = {
    "content-type": file.mime || "application/octet-stream",
    "content-length": String(opts.length),
    "content-disposition": `${inline ? "inline" : "attachment"}; ${dispositionName(file.filename)}`,
    "cache-control": "private, max-age=3600",
    "x-content-type-options": "nosniff",
    "cross-origin-resource-policy": "same-origin",
    "referrer-policy": "no-referrer",
    etag: `"${file.sha256}"`,
  };
  if (!inline) {
    return {
      ...common,
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
      "x-frame-options": "DENY",
    };
  }
  if (kind === "image") {
    return {
      ...common,
      "content-security-policy":
        "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'; sandbox",
      "x-frame-options": "SAMEORIGIN",
    };
  }
  // PDF: the browser's own viewer draws it. Its plugin frame does not run
  // under a CSP sandbox (Chrome blanks the page), so the response only says
  // who may frame it: this site, nobody else.
  return {
    ...common,
    "content-security-policy": "frame-ancestors 'self'",
    "x-frame-options": "SAMEORIGIN",
  };
}
