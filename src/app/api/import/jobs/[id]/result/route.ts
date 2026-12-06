import fs from "node:fs";
import { Readable } from "node:stream";

import { NextResponse } from "next/server";

import {
  importErrorResponse,
  importRequestSession,
} from "@/modules/schedule/import/http";
import { importJobResultFile } from "@/modules/schedule/import/jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Streams a finished preview / compare result (JSON, can be several MB). */
export async function GET(
  request: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const session = await importRequestSession(request, { write: false });
  if (session instanceof NextResponse) return session;
  const { id } = await ctx.params;
  try {
    const file = await importJobResultFile(session, id);
    if (!file) return NextResponse.json({ error: "Not found." }, { status: 404 });
    const body = Readable.toWeb(fs.createReadStream(file)) as ReadableStream;
    return new NextResponse(body, {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-length": String(fs.statSync(file).size),
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    return importErrorResponse(err);
  }
}
