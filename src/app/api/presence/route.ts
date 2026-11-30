import { NextResponse } from "next/server";

import { heartbeatPresence, validPresenceEntity } from "@/lib/live/presence";
import { getSession } from "@/modules/auth/actions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** POST { tabId, entityType, entityId, editing?, leave? } → other viewers. */
export async function POST(request: Request) {
  const session = await getSession();
  if (!session || (session.mfa_required && !session.mfa_ok)) {
    return NextResponse.json({ viewers: [] }, { status: 401 });
  }
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }
  const tabId = String(body.tabId ?? "");
  const entityType = String(body.entityType ?? "");
  const entityId = String(body.entityId ?? "");
  if (!/^[\w-]{6,64}$/.test(tabId) || !validPresenceEntity(entityType, entityId)) {
    return NextResponse.json({ error: "bad presence" }, { status: 400 });
  }
  try {
    const viewers = await heartbeatPresence(session, {
      tabId,
      entityType,
      entityId,
      editing: body.editing === true,
      leave: body.leave === true,
    });
    return NextResponse.json({ viewers }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    console.warn("[presence]", (err as Error).message);
    return NextResponse.json({ viewers: [] });
  }
}
