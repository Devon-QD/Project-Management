import { NextResponse } from "next/server";

import { getSession } from "@/modules/auth/actions";
import { notificationFeed } from "@/modules/notifications/feed";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getSession();
  if (!session || (session.mfa_required && !session.mfa_ok)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const limit = Math.min(
    50,
    Math.max(1, Number(new URL(request.url).searchParams.get("limit")) || 20)
  );
  return NextResponse.json(notificationFeed(session.sub, limit), {
    headers: { "Cache-Control": "no-store" },
  });
}
