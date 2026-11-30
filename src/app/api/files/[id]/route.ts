import { NextResponse } from "next/server";

import { getFileObject, isImageMime, readFileBytes } from "@/lib/files/store";
import { hasPermission } from "@/lib/permissions/check";
import { canViewProject } from "@/lib/permissions/project-acl";
import { getSession } from "@/modules/auth/actions";

export const dynamic = "force-dynamic";

const PERMISSION: Record<string, string> = {
  document_revision: "documents.view",
  site_photo: "projects.view",
  import: "projects.edit",
  other: "projects.view",
};

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || (session.mfa_required && !session.mfa_ok)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await ctx.params;
  const file = getFileObject(id);
  if (!file || file.org_id !== session.org_id) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (file.project_id && !canViewProject(session, file.project_id)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  // Any of the user's roles may grant access (multi-role profiles).
  if (!hasPermission(session, PERMISSION[file.purpose] ?? "projects.view")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const bytes = readFileBytes(file);
  if (!bytes) {
    return NextResponse.json({ error: "File content missing" }, { status: 410 });
  }
  const download =
    new URL(request.url).searchParams.get("download") === "1" ||
    !((isImageMime(file.mime) && !file.mime.includes("svg")) || file.mime === "application/pdf");
  const encoded = encodeURIComponent(file.filename);
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "content-type": file.mime,
      "content-length": String(bytes.length),
      "content-disposition": `${download ? "attachment" : "inline"}; filename="${file.filename.replace(/"/g, "")}"; filename*=UTF-8''${encoded}`,
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
      etag: `"${file.sha256}"`,
    },
  });
}
