import { beforeEach, describe, expect, it, vi } from "vitest";

const { rules, files, current } = vi.hoisted(() => ({
  /** Permission keys the person lacks, and projects they cannot open. */
  rules: { denied: new Set<string>(), hiddenProjects: new Set<string>() },
  files: new Map<string, unknown>(),
  current: { session: null as Record<string, unknown> | null },
}));

vi.mock("@/lib/permissions/check", () => ({
  hasPermission: (_s: unknown, key: string) => !rules.denied.has(key),
}));
vi.mock("@/lib/permissions/project-acl", () => ({
  canViewProject: (_s: unknown, projectId: string) => !rules.hiddenProjects.has(projectId),
}));
vi.mock("@/modules/auth/actions", () => ({
  getSession: async () => current.session,
}));
vi.mock("@/lib/files/store", () => ({
  getFileObject: (id: string) => files.get(id) ?? null,
  readFileBytes: (f: { bytes?: Buffer }) => f.bytes ?? null,
}));

import type { SessionPayload } from "@/lib/auth/session";
import { fileAccess, fileResponseHeaders, previewKind } from "@/lib/files/access";
import type { FileObject } from "@/lib/files/store";
import { GET } from "@/app/api/files/[id]/route";

const session = {
  sub: "user-1",
  org_id: "org-1",
  full_name: "Pat Manager",
  email: "pm@example.com",
  role_name: "Project Manager",
} as unknown as SessionPayload;

function file(over: Partial<FileObject> = {}): FileObject & { bytes: Buffer } {
  return {
    id: "file-1",
    org_id: "org-1",
    project_id: "project-1",
    purpose: "document_revision",
    filename: "Pour plan — rev B.pdf",
    mime: "application/pdf",
    size_bytes: 9,
    sha256: "abc123",
    storage_key: "x",
    uploaded_by: "user-1",
    uploaded_at: "2026-12-01T00:00:00.000Z",
    bytes: Buffer.from("%PDF-1.4\n"),
    ...over,
  };
}

beforeEach(() => {
  rules.denied.clear();
  rules.hiddenProjects.clear();
  files.clear();
  current.session = session as unknown as Record<string, unknown>;
});

describe("who may open a file", () => {
  it("lets project members with the right permission in", () => {
    expect(fileAccess(session, file())).toEqual({ ok: true });
  });

  it("asks people who are not signed in to sign in", () => {
    expect(fileAccess(null, file())).toEqual({ ok: false, status: 401 });
    const halfway = { ...session, mfa_required: true, mfa_ok: false } as SessionPayload;
    expect(fileAccess(halfway, file())).toEqual({ ok: false, status: 401 });
  });

  it("hides files in other organisations and on projects the person cannot open", () => {
    expect(fileAccess(session, file({ org_id: "org-2" }))).toEqual({ ok: false, status: 404 });
    expect(fileAccess(session, null)).toEqual({ ok: false, status: 404 });
    rules.hiddenProjects.add("project-1");
    expect(fileAccess(session, file())).toEqual({ ok: false, status: 404 });
  });

  it("needs the permission for what the file was uploaded for", () => {
    rules.denied.add("documents.view");
    expect(fileAccess(session, file())).toEqual({ ok: false, status: 403 });
    expect(fileAccess(session, file({ purpose: "site_photo", mime: "image/jpeg" }))).toEqual({ ok: true });
    rules.denied.add("projects.edit");
    expect(fileAccess(session, file({ purpose: "import" }))).toEqual({ ok: false, status: 403 });
  });
});

describe("how a file is served", () => {
  it("previews PDFs and raster images, never SVG", () => {
    expect(previewKind("application/pdf")).toBe("pdf");
    expect(previewKind("image/png")).toBe("image");
    expect(previewKind("image/JPEG")).toBe("image");
    expect(previewKind("image/svg+xml")).toBeNull();
    expect(previewKind("text/html")).toBeNull();
    expect(previewKind("")).toBeNull();
  });

  it("shows a PDF inline, framed by this site only", () => {
    const h = fileResponseHeaders(file(), { length: 9 });
    expect(h["content-disposition"]).toBe(
      `inline; filename="Pour plan _ rev B.pdf"; filename*=UTF-8''Pour%20plan%20%E2%80%94%20rev%20B.pdf`
    );
    expect(h["content-security-policy"]).toBe("frame-ancestors 'self'");
    expect(h["x-frame-options"]).toBe("SAMEORIGIN");
    expect(h["cross-origin-resource-policy"]).toBe("same-origin");
    expect(h["x-content-type-options"]).toBe("nosniff");
  });

  it("sandboxes images and makes everything else an unframeable download", () => {
    const img = fileResponseHeaders(file({ mime: "image/png", filename: "site.png" }), { length: 1 });
    expect(img["content-disposition"]).toMatch(/^inline;/);
    expect(img["content-security-policy"]).toContain("sandbox");
    expect(img["content-security-policy"]).toContain("frame-ancestors 'self'");

    for (const f of [
      file({ mime: "image/svg+xml", filename: "logo.svg" }),
      file({ mime: "text/html", filename: "page.html" }),
      file({ mime: "application/vnd.ms-excel", filename: "boq.xls" }),
    ]) {
      const h = fileResponseHeaders(f, { length: 1 });
      expect(h["content-disposition"]).toMatch(/^attachment;/);
      expect(h["content-security-policy"]).toBe("default-src 'none'; frame-ancestors 'none'; sandbox");
      expect(h["x-frame-options"]).toBe("DENY");
    }
    const forced = fileResponseHeaders(file(), { download: true, length: 9 });
    expect(forced["content-disposition"]).toMatch(/^attachment;/);
  });
});

describe("GET /api/files/[id]", () => {
  async function get(id: string, query = "") {
    return GET(new Request(`http://localhost/api/files/${id}${query}`), {
      params: Promise.resolve({ id }),
    });
  }

  it("serves a PDF inline to someone allowed to see it", async () => {
    files.set("file-1", file());
    const res = await get("file-1");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toMatch(/^inline;/);
    expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("%PDF-1.4\n");
    const dl = await get("file-1", "?download=1");
    expect(dl.headers.get("content-disposition")).toMatch(/^attachment;/);
  });

  it("refuses everyone else without serving the bytes", async () => {
    files.set("file-1", file());
    current.session = null;
    expect((await get("file-1")).status).toBe(401);
    current.session = session as unknown as Record<string, unknown>;
    rules.denied.add("documents.view");
    expect((await get("file-1")).status).toBe(403);
    files.set("file-2", file({ id: "file-2", org_id: "org-2" }));
    expect((await get("file-2")).status).toBe(404);
    expect((await get("missing")).status).toBe(404);
  });

  it("says so when the stored bytes are gone", async () => {
    files.set("file-1", { ...file(), bytes: undefined });
    expect((await get("file-1")).status).toBe(410);
  });
});
