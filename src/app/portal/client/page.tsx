import { redirect } from "next/navigation";

import {
  densePadClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { requireSession } from "@/modules/auth/actions";
import {
  portalEntitlements,
  portalKindFromPath,
  resolvePortalAccess,
} from "@/modules/extend/portal-access";
import { listPunch, listRfis } from "@/modules/field-control/store";
import { getProject } from "@/modules/projects/store";
import { statusLabel } from "@/lib/status-label";

type Props = { searchParams: Promise<{ project?: string }> };

export default async function ClientPortalPage({ searchParams }: Props) {
  const session = await requireSession();
  const { project: projectParam } = await searchParams;
  const access = resolvePortalAccess(
    session,
    portalKindFromPath("client"),
    projectParam
  );
  if (!access) redirect("/");

  const project = getProject(access.projectId);
  const portal = access.portalUser;
  const share = portalEntitlements("client");
  const rfis = share.rfis ? listRfis(access.projectId) : [];
  const punch = share.punch ? listPunch(access.projectId) : [];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold">Client portal</h1>
        <p className="text-muted-foreground text-sm">
          {portal?.display_name ?? "Client"} · {project?.name ?? "Project"}
          {access.preview ? " · staff preview" : ""}
        </p>
      </div>
      <section className={cn(floatSurfaceClass, densePadClass)}>
        <h2 className="mb-2 font-semibold">RFIs</h2>
        {rfis.length === 0 ? (
          <p className="text-muted-foreground text-sm">No shared RFIs.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {rfis.map((r) => (
              <li key={r.id}>
                {r.number} · {r.subject} · {statusLabel(r.status)}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className={cn(floatSurfaceClass, densePadClass)}>
        <h2 className="mb-2 font-semibold">Punch</h2>
        {punch.length === 0 ? (
          <p className="text-muted-foreground text-sm">No shared punch items.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {punch.map((p) => (
              <li key={p.id}>
                {p.title} · {statusLabel(p.status)}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
