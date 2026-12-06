import { NextResponse } from "next/server";

import {
  importErrorResponse,
  importRequestSession,
  NO_STORE,
} from "@/modules/schedule/import/http";
import {
  IMPORT_JOB_KINDS,
  parseImportJobInput,
  submitImportJob,
  type ImportJobKind,
} from "@/modules/schedule/import/jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST { kind, input } → { job }. Queues a preview / compare / apply job on
 * a finished upload and returns at once; progress arrives on the live
 * stream (`event: import`) and from GET /api/import/jobs/{id}.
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
  const kind = String(body.kind ?? "") as ImportJobKind;
  if (!IMPORT_JOB_KINDS.includes(kind)) {
    return NextResponse.json({ error: "Unknown job type." }, { status: 400 });
  }
  try {
    const res = await submitImportJob(session, kind, parseImportJobInput(body.input));
    return NextResponse.json(res, { status: res.existing ? 200 : 202, headers: NO_STORE });
  } catch (err) {
    return importErrorResponse(err);
  }
}
