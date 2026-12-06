import { NextResponse } from "next/server";

import { hasPermission } from "@/lib/permissions/check";
import { projectForSession } from "@/modules/projects/resolve";
import {
  importErrorResponse,
  importRequestSession,
  NO_STORE,
} from "@/modules/schedule/import/http";
import { importLimits } from "@/modules/schedule/import/limits";
import { createStagedUpload, maxBytesForName } from "@/modules/schedule/import/staging";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST { filename, size, projectId? } → { uploadId, chunkBytes, chunks }.
 * Starts a chunked schedule upload (1.27.0). The file never travels in one
 * request body: the browser PUTs chunks, then POSTs /complete.
 */
export async function POST(request: Request) {
  const session = await importRequestSession(request, { write: true });
  if (session instanceof NextResponse) return session;
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  }
  const projectId = body.projectId ? String(body.projectId) : null;
  const allowed = projectId
    ? hasPermission(session, "schedule.import", { projectId }) &&
      Boolean(projectForSession(session, projectId))
    : hasPermission(session, "schedule.import") &&
      hasPermission(session, "projects.create");
  if (!allowed) {
    return NextResponse.json({ error: "You cannot import schedules here." }, { status: 403 });
  }
  try {
    const meta = createStagedUpload(
      { org_id: session.org_id, user_id: session.sub },
      { filename: String(body.filename ?? ""), size: Number(body.size) }
    );
    return NextResponse.json(
      {
        uploadId: meta.id,
        chunkBytes: meta.chunk_bytes,
        chunks: meta.chunks,
        maxBytes: maxBytesForName(meta.filename),
        maxTasks: importLimits().maxTasks,
      },
      { headers: NO_STORE }
    );
  } catch (err) {
    return importErrorResponse(err);
  }
}
