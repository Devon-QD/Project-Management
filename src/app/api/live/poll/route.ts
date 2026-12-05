import { NextResponse } from "next/server";

import { touchPresenceFromPoll } from "@/lib/live/presence-keepalive";
import { PRESENCE_ID_RE } from "@/lib/live/presence-types";
import { LIVE_TOPICS, type LiveTopic } from "@/lib/live/types";
import { listLiveEventsSince } from "@/lib/live/publish";
import { liveEventVisible } from "@/lib/live/visibility";
import { getSession } from "@/modules/auth/actions";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(request: Request) {
  const session = await getSession();
  if (!session || (session.mfa_required && !session.mfa_ok)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = new URL(request.url);
  const since = Number(url.searchParams.get("since") ?? "0");
  const projectId = url.searchParams.get("projectId") || null;
  // Stream down: the poll keeps this browser's project presence fresh.
  const browserId = url.searchParams.get("b") ?? "";
  if (PRESENCE_ID_RE.test(browserId)) {
    await touchPresenceFromPoll(session.sub, browserId);
  }
  const topics = (url.searchParams.get("topics") ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter((t): t is LiveTopic => LIVE_TOPICS.includes(t as LiveTopic));
  const payload = await listLiveEventsSince({
    since: Number.isFinite(since) ? since : 0,
    projectId,
    topics: topics.length ? topics : undefined,
  });
  const visible = {
    ...payload,
    events: payload.events.filter((e) => liveEventVisible(session, e)),
  };
  return NextResponse.json(visible, {
    headers: { "Cache-Control": "no-store" },
  });
}
