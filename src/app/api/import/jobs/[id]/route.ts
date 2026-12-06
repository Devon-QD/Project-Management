import { NextResponse } from "next/server";

import {
  importErrorResponse,
  importRequestSession,
  NO_STORE,
} from "@/modules/schedule/import/http";
import { getImportJob } from "@/modules/schedule/import/jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Job status for polling (the live stream is the fast path). */
export async function GET(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const session = await importRequestSession(request, { write: false });
  if (session instanceof NextResponse) return session;
  const { id } = await ctx.params;
  try {
    const job = await getImportJob(session, id);
    if (!job) return NextResponse.json({ error: "Not found." }, { status: 404 });
    return NextResponse.json({ job }, { headers: NO_STORE });
  } catch (err) {
    return importErrorResponse(err);
  }
}
