import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import Link from "next/link";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { floatSurfaceClass, densePadClass } from "@/components/ui/card";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function FieldHubPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "field.view");
  const { id } = await params;
  await requireProjectOrNotFound(id);

  const links = [
    {
      href: `/projects/${id}/field/daily-logs`,
      label: "Site diary",
      hint: "Weather and photos for the day",
    },
    {
      href: `/projects/${id}/field/timesheets`,
      label: "Timesheets",
      hint: "Labour & plant hours, cost, approval",
    },
    {
      href: `/projects/${id}/field/photos`,
      label: "Photos",
      hint: "Take or choose several at once",
    },
    {
      href: `/projects/${id}/documents?type=drawing`,
      label: "Drawing register",
      hint: "Current and old revisions, with their tasks",
    },
    {
      href: `/projects/${id}/field/punch`,
      label: "Punch",
      hint: "Things to fix, with a photo and a due date",
    },
    {
      href: `/projects/${id}/field/calendar`,
      label: "Next 3 weeks",
      hint: "Work coming up",
    },
  ];

  return (
    <PageShell>
      <PageHeader
        title="Field"
        description="Diary, timesheets, photos, punch, and look-ahead."
      />
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="field-hub">
        {links.map((l) => (
          <li key={l.href}>
            <Link
              href={l.href}
              className={`${floatSurfaceClass} ${densePadClass} hover:bg-muted/40 block text-sm font-medium`}
            >
              {l.label}
              <span className="text-muted-foreground mt-1 block text-xs font-normal">
                {l.hint}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </PageShell>
  );
}
