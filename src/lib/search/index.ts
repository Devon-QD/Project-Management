import { searchDirectory } from "@/modules/directory/store";
import { listProjects } from "@/modules/projects/store";
import { listAllTasks } from "@/modules/tasks/store";
import { listLocalUsers } from "@/lib/auth/local-users";

export type SearchHit = {
  type: "project" | "company" | "contact" | "task" | "user" | "action";
  id: string;
  label: string;
  href: string;
  subtitle?: string;
};

export function globalSearch(q: string, limit = 20): SearchHit[] {
  const query = q.trim().toLowerCase();
  if (!query) return [];

  const hits: SearchHit[] = [];

  for (const p of listProjects({ q: query })) {
    hits.push({
      type: "project",
      id: p.id,
      label: p.name,
      subtitle: p.code,
      href: `/projects/${p.id}`,
    });
  }

  const dir = searchDirectory(query);
  for (const c of dir.companies) {
    hits.push({
      type: "company",
      id: c.id,
      label: c.name,
      subtitle: c.company_type,
      href: `/directory/${c.id}`,
    });
  }
  for (const c of dir.contacts) {
    hits.push({
      type: "contact",
      id: c.id,
      label: c.full_name,
      subtitle: c.email ?? undefined,
      href: `/directory/${c.company_id}`,
    });
  }

  for (const t of listAllTasks()) {
    if (
      t.title.toLowerCase().includes(query) ||
      t.description.toLowerCase().includes(query)
    ) {
      hits.push({
        type: "task",
        id: t.id,
        label: t.title,
        subtitle: t.status,
        href: `/projects/${t.project_id}/tasks`,
      });
    }
  }

  for (const u of listLocalUsers()) {
    if (
      u.full_name.toLowerCase().includes(query) ||
      u.email.toLowerCase().includes(query)
    ) {
      hits.push({
        type: "user",
        id: u.id,
        label: u.full_name,
        subtitle: u.email,
        href: "/admin/users",
      });
    }
  }

  return hits.slice(0, limit);
}
