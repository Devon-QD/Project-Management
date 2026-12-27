import Link from "next/link";
import { redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { portalHomeForEmail } from "@/lib/auth/portal-home";
import { APP_NAME } from "@/lib/constants";
import { orgDisplayName } from "@/lib/org/settings-store";
import { ensureSqlSotHydrated } from "@/lib/persistence/request";
import { getSession, logoutAction } from "@/modules/auth/actions";

export default async function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await ensureSqlSotHydrated();
  const session = await getSession();
  if (!session) redirect("/login");
  const brand = orgDisplayName(session.org_id, APP_NAME);

  return (
    <div className="bg-canvas min-h-dvh">
      <header className="border-border bg-card/80 border-b px-6 py-4 backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-heading text-lg font-bold">{brand} portal</p>
            <p className="text-muted-foreground text-xs">
              Invited, scoped items only · America/Port_of_Spain
            </p>
          </div>
          <nav className="flex flex-wrap items-center gap-3 text-sm">
            {/* A portal account has one portal; only staff switch between them. */}
            {portalHomeForEmail(session.email) ? null : (
              <>
                <Link className="underline" href="/portal/client">
                  Client
                </Link>
                <Link className="underline" href="/portal/sub">
                  Subcontractor
                </Link>
                <Link className="underline" href="/projects">
                  Back to projects
                </Link>
              </>
            )}
            <span className="text-muted-foreground text-xs">{session.email}</span>
            <form action={logoutAction}>
              <Button type="submit" size="sm" variant="outline">
                Sign out
              </Button>
            </form>
          </nav>
        </div>
      </header>
      <main className="p-6">{children}</main>
    </div>
  );
}
