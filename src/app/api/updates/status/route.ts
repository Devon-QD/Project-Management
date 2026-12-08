import { NextResponse } from "next/server";

import { sessionIsAdmin } from "@/lib/permissions/session-roles";
import { getSession } from "@/modules/auth/actions";
import { updateOverview } from "@/modules/updates/store";

export const dynamic = "force-dynamic";

/** Polled by the Updates page while an update runs (Admins only). */
export async function GET() {
  const session = await getSession();
  if (!session || !sessionIsAdmin(session)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  return NextResponse.json(updateOverview(), {
    headers: { "cache-control": "no-store" },
  });
}
