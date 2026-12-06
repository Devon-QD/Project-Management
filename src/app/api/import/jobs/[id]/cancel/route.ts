import { NextResponse } from "next/server";

import {
  importErrorResponse,
  importRequestSession,
  NO_STORE,
} from "@/modules/schedule/import/http";
import { cancelImportJob } from "@/modules/schedule/import/jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Cancel a queued or running job. Running writes roll back. */
export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const session = await importRequestSession(request, { write: true });
  if (session instanceof NextResponse) return session;
  const { id } = await ctx.params;
  try {
    const job = await cancelImportJob(session, id);
    if (!job) return NextResponse.json({ error: "Not found." }, { status: 404 });
    return NextResponse.json({ job }, { headers: NO_STORE });
  } catch (err) {
    return importErrorResponse(err);
  }
}
