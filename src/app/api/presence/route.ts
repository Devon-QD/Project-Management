import { NextResponse } from "next/server";

import {
  heartbeatPresence,
  joinProjectPresence,
  leaveProjectPresence,
  validPresenceEntity,
} from "@/lib/live/presence";
import {
  PRESENCE_ID_RE,
  PROJECT_PRESENCE_TYPE,
  cleanViewLabel,
} from "@/lib/live/presence-types";
import { canViewProject } from "@/lib/permissions/project-acl";
import { ensureSqlSotHydrated } from "@/lib/persistence/request";
import { getSession } from "@/modules/auth/actions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST { tabId, entityType, entityId, editing?, leave? } → other viewers.
 * entityType "project" (1.13.0) also takes { browserId, view }: a join or
 * tab change, pushed to everyone on the project over the live stream.
 */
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
  if (entityType === PROJECT_PRESENCE_TYPE) {
    return projectPresence(session, body, tabId, entityId);
  }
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

async function projectPresence(
  session: NonNullable<Awaited<ReturnType<typeof getSession>>>,
  body: Record<string, unknown>,
  tabId: string,
  projectId: string
) {
  if (!PRESENCE_ID_RE.test(tabId) || !/^[\w-]{1,80}$/.test(projectId)) {
    return NextResponse.json({ error: "bad presence" }, { status: 400 });
  }
  try {
    if (body.leave === true) {
      await leaveProjectPresence(session, { tabId, projectId });
      return NextResponse.json({ viewers: [] });
    }
    // An idle worker may have dropped project_members from RAM.
    await ensureSqlSotHydrated();
    if (!canViewProject(session, projectId)) {
      return NextResponse.json({ viewers: [] }, { status: 404 });
    }
    const browserId = String(body.browserId ?? "");
    const viewers = await joinProjectPresence(session, {
      tabId,
      browserId: PRESENCE_ID_RE.test(browserId) ? browserId : null,
      projectId,
      view: cleanViewLabel(body.view),
    });
    return NextResponse.json({ viewers }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    console.warn("[presence] project:", (err as Error).message);
    return NextResponse.json({ viewers: [] });
  }
}
