import { ensureDemoSeed, DEMO_PROJECT_ID } from "@/lib/demo/seed";
import { ensureFieldControlSeed, listPunch, listRfis } from "@/modules/field-control/store";
import { listTasks } from "@/modules/tasks/store";
import { getProject } from "@/modules/projects/store";
import { listPortalUsers } from "@/modules/extend/store";

export default function ClientPortalPage() {
  ensureDemoSeed();
  ensureFieldControlSeed();
  const project = getProject(DEMO_PROJECT_ID);
  const portal = listPortalUsers().find((p) => p.portal === "client");
  const tasks = listTasks(DEMO_PROJECT_ID).slice(0, 8);
  const rfis = listRfis(DEMO_PROJECT_ID);
  const punch = listPunch(DEMO_PROJECT_ID);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold">Client portal</h1>
        <p className="text-muted-foreground text-sm">
          Signed in as {portal?.email ?? "client@portal.pm-tu.local"} ·{" "}
          {project?.name ?? "Project"}
        </p>
      </div>
      <section>
        <h2 className="mb-2 font-semibold">Shared tasks</h2>
        <ul className="space-y-1 text-sm">
          {tasks.map((t) => (
            <li key={t.id}>
              {t.title} · {t.status} · {t.progress}%
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="mb-2 font-semibold">RFIs</h2>
        <ul className="space-y-1 text-sm">
          {rfis.map((r) => (
            <li key={r.id}>
              {r.number} · {r.subject} · {r.status}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="mb-2 font-semibold">Punch</h2>
        <ul className="space-y-1 text-sm">
          {punch.map((p) => (
            <li key={p.id}>
              {p.title} · {p.status}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
