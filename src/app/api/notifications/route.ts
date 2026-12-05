import { NextResponse } from "next/server";

import { reloadSqlCollections } from "@/lib/persistence/sync";
import { getSession } from "@/modules/auth/actions";
import { notificationFeed } from "@/modules/notifications/feed";

export const dynamic = "force-dynamic";

/**
 * What the bell reads. The bell refetches the moment a push says a
 * notification was saved (1.20.0), possibly on a worker that has not seen
 * the row yet: check Postgres generations first (one small query; a reload
 * only when something changed).
 */
const FEED_COLLECTIONS = ["notifications", "mentions", "task_comments", "tasks"];

export async function GET(request: Request) {
  const session = await getSession();
  if (!session || (session.mfa_required && !session.mfa_ok)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const limit = Math.min(
    50,
    Math.max(1, Number(new URL(request.url).searchParams.get("limit")) || 20)
  );
  await reloadSqlCollections(new Set(FEED_COLLECTIONS), { force: true });
  return NextResponse.json(notificationFeed(session.sub, limit), {
    headers: { "Cache-Control": "no-store" },
  });
}
