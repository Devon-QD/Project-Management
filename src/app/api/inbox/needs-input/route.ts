import { NextResponse } from "next/server";

import { reloadSqlCollections } from "@/lib/persistence/sync";
import { getSession } from "@/modules/auth/actions";
import {
  NEEDS_INPUT_COLLECTIONS,
  loadNeedsInput,
} from "@/modules/inbox/needs-input-server";
import { unreadCount } from "@/modules/notifications/store";

export const dynamic = "force-dynamic";

/** Sidebar Inbox badge (1.12.0): how much needs my input, and unread notices. */
export async function GET() {
  const session = await getSession();
  if (!session || (session.mfa_required && !session.mfa_ok)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Refetched on a live push (1.20.0): always check Postgres generations.
  await reloadSqlCollections(new Set(NEEDS_INPUT_COLLECTIONS), { force: true });
  const { summary } = loadNeedsInput(session);
  return NextResponse.json(
    {
      needsInput: summary.total,
      overdue: summary.overdue,
      blockers: summary.blockers,
      unread: unreadCount(session.sub),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
