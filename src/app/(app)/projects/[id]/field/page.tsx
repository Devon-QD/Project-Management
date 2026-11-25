import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/page-header";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { requireSession } from "@/modules/auth/actions";
import { getProject } from "@/modules/projects/store";

type Props = { params: Promise<{ id: string }> };

export default async function FieldHubPage({ params }: Props) {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "field.view");
  const { id } = await params;
  if (!getProject(id)) notFound();

  const links = [
    { href: `/projects/${id}/field/daily-logs`, label: "Daily logs" },
    { href: `/projects/${id}/field/photos`, label: "Photos & Site Mode" },
    { href: `/projects/${id}/field/calendar`, label: "Calendar & look-ahead" },
  ];

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader title="Field" description="Logs, photos, and look-ahead." />
      <ul className="grid gap-3 sm:grid-cols-3">
        {links.map((l) => (
          <li key={l.href}>
            <Link
              href={l.href}
              className="hover:bg-muted/40 block rounded-lg border p-4 text-sm font-medium"
            >
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
