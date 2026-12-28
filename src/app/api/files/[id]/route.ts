import { NextResponse } from "next/server";

import { fileAccess, fileResponseHeaders } from "@/lib/files/access";
import { getFileObject, readFileBytes } from "@/lib/files/store";
import { ensureSqlSotHydrated } from "@/lib/persistence/request";
import { getSession } from "@/modules/auth/actions";

export const dynamic = "force-dynamic";

const ERRORS = {
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not found",
} as const;

/**
 * Uploaded files. PDFs and raster images open inline (the notes pane
 * preview frames them, same origin only); everything else downloads.
 * Rules and headers: src/lib/files/access.ts.
 */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  const { id } = await ctx.params;
  // A worker nobody used for a while holds no file list: load it first.
  if (session) await ensureSqlSotHydrated();
  const file = session ? getFileObject(id) : null;
  const access = fileAccess(session, file);
  if (!access.ok) {
    return NextResponse.json({ error: ERRORS[access.status] }, { status: access.status });
  }
  const bytes = readFileBytes(file!);
  if (!bytes) {
    return NextResponse.json({ error: "File content missing" }, { status: 410 });
  }
  const download = new URL(request.url).searchParams.get("download") === "1";
  return new NextResponse(new Uint8Array(bytes), {
    headers: fileResponseHeaders(file!, { download, length: bytes.length }),
  });
}
