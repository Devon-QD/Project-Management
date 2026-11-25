import { searchDirectory } from "@/modules/directory/store";
import {
  listChangeOrders,
  listPunch,
  listRfis,
  listSubmittals,
} from "@/modules/field-control/store";
import { listProjects } from "@/modules/projects/store";
import { listAllTasks } from "@/modules/tasks/store";
import { listLocalUsers } from "@/lib/auth/local-users";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";

export type SearchHit = {
  type:
    | "project"
    | "company"
    | "contact"
    | "task"
    | "user"
    | "action"
    | "rfi"
    | "submittal"
    | "change_order"
    | "punch";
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

  const controlHref = `/projects/${DEMO_PROJECT_ID}/control`;
  for (const r of listRfis(DEMO_PROJECT_ID)) {
    if (
      r.number.toLowerCase().includes(query) ||
      r.subject.toLowerCase().includes(query) ||
      r.question.toLowerCase().includes(query)
    ) {
      hits.push({
        type: "rfi",
        id: r.id,
        label: `${r.number} ${r.subject}`,
        subtitle: r.status,
        href: `${controlHref}?tab=rfis`,
      });
    }
  }
  for (const s of listSubmittals(DEMO_PROJECT_ID)) {
    if (
      s.number.toLowerCase().includes(query) ||
      s.title.toLowerCase().includes(query) ||
      s.spec_section.toLowerCase().includes(query)
    ) {
      hits.push({
        type: "submittal",
        id: s.id,
        label: `${s.number} ${s.title}`,
        subtitle: s.status,
        href: `${controlHref}?tab=submittals`,
      });
    }
  }
  for (const c of listChangeOrders(DEMO_PROJECT_ID)) {
    if (
      c.number.toLowerCase().includes(query) ||
      c.title.toLowerCase().includes(query)
    ) {
      hits.push({
        type: "change_order",
        id: c.id,
        label: `${c.number} ${c.title}`,
        subtitle: c.status,
        href: `${controlHref}?tab=changes`,
      });
    }
  }
  for (const p of listPunch(DEMO_PROJECT_ID)) {
    if (
      p.title.toLowerCase().includes(query) ||
      p.location.toLowerCase().includes(query)
    ) {
      hits.push({
        type: "punch",
        id: p.id,
        label: p.title,
        subtitle: p.location,
        href: `${controlHref}?tab=punch`,
      });
    }
  }

  return hits.slice(0, limit);
}
