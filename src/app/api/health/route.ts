import { NextResponse } from "next/server";

import { APP_NAME } from "@/lib/constants";

export const dynamic = "force-dynamic";

/** Liveness probe for uptime monitors and CI smoke (SPEC §19.4). */
export async function GET() {
  return NextResponse.json({
    ok: true,
    app: APP_NAME,
    phase: "0.4",
    time: new Date().toISOString(),
  });
}
