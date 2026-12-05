import { NextResponse } from "next/server";

import { listEmailMessages } from "@/lib/email/store";
import { hasBackupToken } from "@/lib/install/backup-token";
import { DEMO_ORG_ID } from "@/lib/permissions";

export const dynamic = "force-dynamic";

/**
 * Development only: the newest outbox messages to one address, so e2e can
 * follow an emailed invite link. 404 in a production build; needs the
 * data-dir backup token like /api/dev/unlock.
 *   GET /api/dev/outbox?to=person@example.com
 */
export async function GET(request: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  if (!hasBackupToken(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const to = (new URL(request.url).searchParams.get("to") ?? "")
    .trim()
    .toLowerCase();
  if (!to) return NextResponse.json({ error: "to required" }, { status: 400 });
  const messages = listEmailMessages(DEMO_ORG_ID, 200)
    .filter((m) => m.to_email.toLowerCase() === to)
    .slice(0, 10)
    .map((m) => ({
      id: m.id,
      subject: m.subject,
      template_key: m.template_key,
      status: m.status,
      provider: m.provider,
      text_body: m.text_body,
      created_at: m.created_at,
    }));
  return NextResponse.json({ messages });
}
