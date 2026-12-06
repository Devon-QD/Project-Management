import { NextResponse } from "next/server";

import type { SessionPayload } from "@/lib/auth/session";
import { ensureSqlSotHydrated } from "@/lib/persistence/request";
import { getSession } from "@/modules/auth/actions";
import { ImportJobError } from "@/modules/schedule/import/jobs";
import { StagingError } from "@/modules/schedule/import/staging";
import { ZipRejectedError } from "@/modules/schedule/import/zip-extract";

/**
 * Shared guard for /api/import/* (1.27.0): a signed-in, MFA-complete
 * session, and for writes a same-origin request that carries the import
 * header (a cross-site form or fetch can do neither).
 */
export const IMPORT_HEADER = "x-pmtu-import";

export async function importRequestSession(
  request: Request,
  opts: { write: boolean }
): Promise<SessionPayload | NextResponse> {
  if (opts.write) {
    if (request.headers.get(IMPORT_HEADER) !== "1") {
      return NextResponse.json({ error: "Missing import header." }, { status: 400 });
    }
    const origin = request.headers.get("origin");
    if (origin) {
      const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
      let originHost = "";
      try {
        originHost = new URL(origin).host;
      } catch {
        // fall through to reject
      }
      if (!host || originHost !== host) {
        return NextResponse.json({ error: "Cross-site request refused." }, { status: 403 });
      }
    }
  }
  const session = await getSession();
  if (!session || (session.mfa_required && !session.mfa_ok)) {
    return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  }
  await ensureSqlSotHydrated();
  return session;
}

export function importErrorResponse(err: unknown) {
  if (err instanceof StagingError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (err instanceof ImportJobError) {
    return NextResponse.json(
      { error: err.message, code: err.code, ...err.extra },
      { status: err.status }
    );
  }
  if (err instanceof ZipRejectedError) {
    return NextResponse.json({ error: err.message, code: "zip_rejected" }, { status: 422 });
  }
  console.error("[import-api]", err);
  return NextResponse.json({ error: "Import request failed." }, { status: 500 });
}

export const NO_STORE = { "cache-control": "no-store" };
