import { NextResponse } from "next/server";

import {
  importErrorResponse,
  importRequestSession,
  NO_STORE,
} from "@/modules/schedule/import/http";
import { IMPORT_CHUNK_BYTES } from "@/modules/schedule/import/limits";
import { putStagedChunk } from "@/modules/schedule/import/staging";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** PUT raw bytes of one chunk (at most 4 MB) of a staged upload. */
export async function PUT(
  request: Request,
  ctx: { params: Promise<{ id: string; index: string }> }
) {
  const session = await importRequestSession(request, { write: true });
  if (session instanceof NextResponse) return session;
  const { id, index } = await ctx.params;
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > IMPORT_CHUNK_BYTES) {
    return NextResponse.json({ error: "Chunk too large." }, { status: 413 });
  }
  try {
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > IMPORT_CHUNK_BYTES) {
      return NextResponse.json({ error: "Chunk too large." }, { status: 413 });
    }
    const res = putStagedChunk(
      id,
      { org_id: session.org_id, user_id: session.sub },
      Number(index),
      bytes
    );
    return NextResponse.json(res, { headers: NO_STORE });
  } catch (err) {
    return importErrorResponse(err);
  }
}
