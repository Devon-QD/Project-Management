import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { hasPermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { listSessionsAction } from "@/modules/sessions/actions";
import { SessionsClient } from "@/modules/sessions/sessions-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { searchParams: Promise<{ scope?: string; focus?: string }> };

export default async function SessionsPage({ searchParams }: Props) {
  const session = await requireSession();
  const { scope, focus } = await searchParams;
  const canOrg = hasPermission(session, "users.manage");
  const data = await listSessionsAction(scope === "org" ? "org" : "mine");

  return (
    <PageShell>
      <PageHeader
        title="Sessions & devices"
        description="Where you are signed in. Signing a session out ends it on its next request."
      />
      {canOrg ? (
        <nav className="flex gap-2 text-sm">
          <Link
            href="/account/sessions"
            className={data.scope === "mine" ? "font-semibold" : "text-primary hover:underline"}
          >
            My sessions
          </Link>
          <span className="text-muted-foreground">·</span>
          <Link
            href="/account/sessions?scope=org"
            className={data.scope === "org" ? "font-semibold" : "text-primary hover:underline"}
          >
            Everyone in the organisation
          </Link>
        </nav>
      ) : null}
      <SessionsClient
        rows={data.rows}
        currentSid={data.currentSid}
        showUser={data.scope === "org"}
        focusSid={focus ?? null}
      />
    </PageShell>
  );
}
