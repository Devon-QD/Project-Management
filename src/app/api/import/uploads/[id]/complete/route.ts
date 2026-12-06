import { NextResponse } from "next/server";

import {
  importErrorResponse,
  importRequestSession,
  NO_STORE,
} from "@/modules/schedule/import/http";
import { completeStagedUpload } from "@/modules/schedule/import/staging";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Join the chunks, hash the file and detect its format. */
export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const session = await importRequestSession(request, { write: true });
  if (session instanceof NextResponse) return session;
  const { id } = await ctx.params;
  try {
    const meta = await completeStagedUpload(id, {
      org_id: session.org_id,
      user_id: session.sub,
    });
    return NextResponse.json(
      {
        uploadId: meta.id,
        filename: meta.filename,
        size: meta.size,
        sha256: meta.sha256,
        format: meta.format,
      },
      { headers: NO_STORE }
    );
  } catch (err) {
    return importErrorResponse(err);
  }
}
