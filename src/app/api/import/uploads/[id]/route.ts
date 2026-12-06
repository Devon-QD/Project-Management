import { NextResponse } from "next/server";

import {
  importErrorResponse,
  importRequestSession,
} from "@/modules/schedule/import/http";
import {
  deleteStagedUpload,
  getStagedUpload,
} from "@/modules/schedule/import/staging";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Discard a staged upload (wizard closed or cancelled). */
export async function DELETE(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const session = await importRequestSession(request, { write: true });
  if (session instanceof NextResponse) return session;
  const { id } = await ctx.params;
  try {
    getStagedUpload(id, { org_id: session.org_id, user_id: session.sub });
    deleteStagedUpload(id);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return importErrorResponse(err);
  }
}
