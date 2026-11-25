import { notFound } from "next/navigation";

import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { getProject } from "@/modules/projects/store";

type Props = { params: Promise<{ id: string }> };

/** Placeholder until Phase 1.12 Gantt. */
export default async function ProjectSchedulePage({ params }: Props) {
  const session = await requireSession();
  await requirePermission(session, "schedule.view");
  const { id } = await params;
  if (!getProject(id)) notFound();

  return (
    <div className="p-6">
      <h2 className="text-lg font-semibold">Schedule</h2>
      <p className="text-muted-foreground mt-2 text-sm">
        Gantt, CPM and baselines arrive in Phase 1.12. Task dates are editable from
        Tasks in the meantime.
      </p>
    </div>
  );
}
