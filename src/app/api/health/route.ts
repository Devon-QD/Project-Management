import { NextResponse } from "next/server";

import { APP_NAME, APP_VERSION } from "@/lib/constants";
import { liveListenHealth } from "@/lib/live/listen";
import { persistenceHealth } from "@/lib/persistence/sync";

export const dynamic = "force-dynamic";

/**
 * Liveness probe for uptime monitors and CI smoke (SPEC §19.4). Always 200
 * while the process serves; `persistence.status` reports write-behind health.
 */
export async function GET() {
  const persistence = persistenceHealth();
  return NextResponse.json({
    ok: true,
    // "degraded": the app answers, but changes are not reaching the database.
    status: persistence.status === "degraded" ? "degraded" : "ok",
    app: APP_NAME,
    version: APP_VERSION,
    build: process.env.NEXT_PUBLIC_PM_TU_BUILD_ID ?? null,
    phase: "0.4",
    time: new Date().toISOString(),
    persistence,
    live: liveListenHealth(),
  });
}
