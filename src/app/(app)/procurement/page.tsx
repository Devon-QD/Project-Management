import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import {
  densePadClass,
  floatHoverClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { requirePermission } from "@/lib/permissions/check";
import { cn } from "@/lib/utils";
import { requireSession } from "@/modules/auth/actions";
import { listPackages } from "@/modules/procurement/packages/store";
import { getProject, listProjects } from "@/modules/projects/store";

export default async function ProcurementHomePage() {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermission(session, "procurement.view");

  const packages = listPackages();
  const projects = listProjects();

  const links = [
    { href: "/procurement/suppliers", label: "Suppliers & scorecards" },
    { href: "/procurement/requests", label: "Purchase requests" },
    { href: "/procurement/orders", label: "Purchase orders" },
    { href: "/procurement/approvals", label: "Approvals" },
    { href: "/procurement/deliveries", label: "Deliveries" },
    { href: "/procurement/dashboard", label: "Procurement dashboard" },
  ];

  const byProject = projects
    .map((p) => ({
      project: p,
      count: packages.filter((x) => x.project_id === p.id).length,
    }))
    .filter((r) => r.count > 0);

  return (
    <PageShell>
      <PageHeader
        title="Procurement"
        description="Organisation rollup. Day-to-day package work and A–H trackers live under each Project → Procurement."
      />

      <section className={cn(floatSurfaceClass, densePadClass, "space-y-3")}>
        <h2 className="text-sm font-semibold">Project hubs</h2>
        {byProject.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No project packages yet. Open a project and use its Procurement tab.
            Demo:{" "}
            <Link
              className="underline"
              href={`/projects/${DEMO_PROJECT_ID}/procurement`}
            >
              {getProject(DEMO_PROJECT_ID)?.name ?? "demo project"}
            </Link>
            .
          </p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {byProject.map(({ project, count }) => (
              <li key={project.id}>
                <Link
                  href={`/projects/${project.id}/procurement`}
                  className={cn(
                    "block text-sm outline-none",
                    floatSurfaceClass,
                    densePadClass,
                    floatHoverClass,
                    "focus-visible:ring-ring focus-visible:ring-2"
                  )}
                >
                  <span className="font-medium">
                    {project.code} · {project.name}
                  </span>
                  <span className="text-muted-foreground mt-0.5 block text-xs">
                    {count} package{count === 1 ? "" : "s"}
                  </span>
                </Link>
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
