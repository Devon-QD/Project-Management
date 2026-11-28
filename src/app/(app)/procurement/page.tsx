import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { ProgressFill, healthTone } from "@/components/progress-fill";
import {
  densePadClass,
  floatHoverClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requirePermission } from "@/lib/permissions/check";
import { filterVisibleProjects } from "@/lib/permissions/project-acl";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { cn } from "@/lib/utils";
import { requireSession } from "@/modules/auth/actions";
import { HubArchiveButton } from "@/modules/procurement/hub-archive-button";
import { buildProcurementHubCards } from "@/modules/procurement/packages/hub";
import { listPackages } from "@/modules/procurement/packages/store";
import { listProjects } from "@/modules/projects/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function ProcurementHomePage() {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermission(session, "procurement.view");

  const packages = listPackages();
  const projects = filterVisibleProjects(session, listProjects());
  const cards = buildProcurementHubCards({ projects, packages });
  const canArchive = roleHasPermission(session.role_name, "projects.edit");

  const links = [
    { href: "/procurement/suppliers", label: "Suppliers & scorecards" },
    { href: "/procurement/requests", label: "Purchase requests" },
    { href: "/procurement/orders", label: "Purchase orders" },
    { href: "/procurement/approvals", label: "Approvals" },
    { href: "/procurement/deliveries", label: "Deliveries" },
    { href: "/procurement/dashboard", label: "Procurement dashboard" },
  ];

  return (
    <PageShell>
      <PageHeader
        title="Procurement"
        description="Organisation rollup. Incomplete projects first. Archive hides a finished project from this hub without deleting packages."
      />

      <section className={cn(floatSurfaceClass, densePadClass, "space-y-3")}>
        <h2 className="text-sm font-semibold">Project hubs</h2>
        {cards.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No open project packages. Open a project and use its Procurement
            tab.
          </p>
        ) : (
          <ul
            className="grid min-w-0 gap-2 sm:grid-cols-2"
            data-testid="procurement-hub-cards"
          >
            {cards.map((card) => (
              <li key={card.projectId}>
                <div
                  data-testid={`hub-card-${card.projectId}`}
                  data-pct={card.pct}
                  data-complete={card.complete ? "true" : "false"}
                  className={cn(
                    floatSurfaceClass,
                    densePadClass,
                    floatHoverClass,
                    "flex min-w-0 flex-col gap-3 overflow-hidden"
                  )}
                >
                  <Link
                    href={`/projects/${card.projectId}/procurement`}
                    className="focus-visible:ring-ring block text-sm outline-none focus-visible:ring-2"
                  >
                    <span className="font-medium">
                      {card.code} · {card.name}
                    </span>
                    <span className="text-muted-foreground mt-0.5 block text-xs">
                      {card.packageCount} package
                      {card.packageCount === 1 ? "" : "s"}
                    </span>
                  </Link>
                  <ProgressFill
                    value={card.pct}
                    layout="inline"
                    label={`${card.code} complete`}
                    tone={healthTone(
                      card.pct >= 100 ? "green" : card.pct > 0 ? "amber" : "red"
                    )}
                    className="w-full"
                  />
                  {canArchive && card.complete ? (
                    <HubArchiveButton
                      projectId={card.projectId}
                      projectName={card.name}
                    />
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Organisation tools</h2>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {links.map((l) => (
            <li key={l.href}>
              <Link
                href={l.href}
                className={cn(
                  "block text-sm font-medium outline-none",
                  floatSurfaceClass,
                  densePadClass,
                  floatHoverClass,
                  "focus-visible:ring-ring focus-visible:ring-2"
                )}
              >
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </PageShell>
  );
}
