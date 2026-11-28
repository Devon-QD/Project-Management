import { NextResponse } from "next/server";

import { liveListenHealth } from "@/lib/live/listen";
import { persistenceHealth } from "@/lib/persistence/sync";

export const dynamic = "force-dynamic";

/**
 * Readiness probe for Docker / Portainer. /api/health stays liveness (always
 * 200 while Next serves). This returns 503 until SQL SoT and LISTEN are up.
 */
export async function GET() {
  const persistence = persistenceHealth();
  const live = liveListenHealth();
  const ready =
    persistence.sql_sot === true &&
    persistence.backend === "postgres" &&
    live.listening === true;
  return NextResponse.json(
    {
      ready,
      sql_sot: persistence.sql_sot,
      backend: persistence.backend,
      listening: live.listening,
    },
    { status: ready ? 200 : 503 }
  );
}
