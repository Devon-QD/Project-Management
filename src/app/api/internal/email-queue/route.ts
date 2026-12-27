import { NextResponse } from "next/server";

import { drainEmailQueue } from "@/lib/email/send";
import { hasBackupToken } from "@/lib/install/backup-token";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";

export const dynamic = "force-dynamic";

/** Send what is waiting in the email outbox. Local timer, every minute. */
export async function POST(request: Request) {
  if (!hasBackupToken(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  await reloadSqlCollections(
    new Set(["email_messages", "email_settings", "org_secrets"]),
    { force: true }
  );
  const results = await drainEmailQueue(20);
  await flushPersistence(null);
  return NextResponse.json({ handled: results.length });
}
