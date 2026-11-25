import Link from "next/link";
import { notFound } from "next/navigation";

import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { getProjectWorkspaceAction } from "@/modules/projects/actions";

type Props = {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
};

export default async function ProjectWorkspaceLayout({ children, params }: Props) {
  const session = await requireSession();
  await requirePermission(session, "projects.view");
  const { id } = await params;
  const data = await getProjectWorkspaceAction(id);
  if (!data) notFound();
  const { project } = data;

  const tabs = [
    { href: `/projects/${id}`, label: "Overview" },
    { href: `/projects/${id}/dashboard`, label: "Dashboard" },
    { href: `/projects/${id}/tasks`, label: "Tasks" },
    { href: `/projects/${id}/schedule`, label: "Schedule" },
    { href: `/projects/${id}/team`, label: "Team" },
    { href: `/projects/${id}/budget`, label: "Budget" },
    { href: `/projects/${id}/cost`, label: "Cost" },
    { href: `/projects/${id}/documents`, label: "Documents" },
    { href: `/projects/${id}/field`, label: "Field" },
    { href: `/projects/${id}/control`, label: "Control" },
    { href: `/projects/${id}/reports`, label: "Reports" },
    { href: `/settings/scale`, label: "Scale" },
  ];

  return (
    <div className="flex min-h-full flex-col">
      <div className="border-b px-6 pt-6">
        <div className="mb-4">
          <p className="text-muted-foreground font-mono text-xs">{project.code}</p>
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            {project.name}
          </h1>
          <p className="text-muted-foreground text-sm capitalize">
            {project.status.replace("_", " ")} · health {project.health}
          </p>
        </div>
        <nav className="flex gap-4 text-sm" aria-label="Project">
          {tabs.map((t) => (
            <Link
              key={t.href}
              href={t.href}
              className="text-muted-foreground hover:text-foreground border-b-2 border-transparent pb-2 hover:border-foreground"
            >
              {t.label}
            </Link>
          ))}
        </nav>
      </div>
      <div className="flex-1">{children}</div>
    </div>
  );
}
