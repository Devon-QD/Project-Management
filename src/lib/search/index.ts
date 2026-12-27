import { searchDirectory } from "@/modules/directory/store";
import {
  listAllChangeOrders,
  listAllPunch,
  listAllRfis,
  listAllSubmittals,
} from "@/modules/field-control/store";
import { listProjects } from "@/modules/projects/store";
import {
  listMasterMembers,
  listMasters,
} from "@/modules/schedule/master-store";
import { listAllTasks } from "@/modules/tasks/store";
import { listLocalUsers } from "@/lib/auth/local-users";
import { portalHomeForEmail } from "@/lib/auth/portal-home";
import type { SessionPayload } from "@/lib/auth/session";
import { hasPermission } from "@/lib/permissions/check";
import type { ProjectAclSession } from "@/lib/permissions/project-acl";
import {
  filterVisibleProjects,
  isProjectVisibleTo,
  orgBypassesProjectMembership,
} from "@/lib/permissions/project-acl";

export type SearchHit = {
  type:
    | "project"
    | "master"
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

function masterVisibleTo(session: ProjectAclSession, masterId: string) {
  if (orgBypassesProjectMembership(session)) return true;
  const members = listMasterMembers(masterId);
  return members.some((m) => isProjectVisibleTo(session, m.project_id));
}

export function globalSearch(
  q: string,
  limit = 20,
  session?: SessionPayload
): SearchHit[] {
  const query = q.trim().toLowerCase();
  if (!query || !session) return [];

  const hits: SearchHit[] = [];
  const visibleProjects = filterVisibleProjects(session, listProjects());

  for (const p of visibleProjects) {
    const hay = `${p.name} ${p.code} ${p.site_address ?? ""}`.toLowerCase();
    if (!hay.includes(query)) continue;
    hits.push({
      type: "project",
      id: p.id,
      label: p.name,
      subtitle:
        p.site_address && p.site_address.toLowerCase().includes(query)
          ? p.site_address
          : p.code,
      href: `/projects/${p.id}`,
    });
  }

  for (const master of listMasters()) {
    if (!masterVisibleTo(session, master.id)) continue;
    if (
      master.name.toLowerCase().includes(query) ||
      master.description.toLowerCase().includes(query)
    ) {
      hits.push({
        type: "master",
        id: master.id,
        label: master.name,
        subtitle: "Master schedule",
        href: `/masters/${master.id}`,
      });
    }
  }

  // People and companies need the same permission as their own pages, and a
  // portal guest never sees them.
  const outsider = portalHomeForEmail(session.email) != null;
  const dir =
    !outsider && hasPermission(session, "directory.view")
      ? searchDirectory(query)
      : { companies: [], contacts: [] };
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
    if (!isProjectVisibleTo(session, t.project_id)) continue;
    if (
      t.title.toLowerCase().includes(query) ||
      t.description.toLowerCase().includes(query)
    ) {
      hits.push({
        type: "task",
        id: t.id,
        label: t.title,
        subtitle: t.at_risk ? `${t.status} · at risk` : t.status,
        href: `/projects/${t.project_id}/tasks?task=${t.id}`,
      });
    }
  }

  const seesUsers = !outsider && hasPermission(session, "users.view");
  for (const u of seesUsers ? listLocalUsers() : []) {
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

  for (const r of listAllRfis()) {
    if (!isProjectVisibleTo(session, r.project_id)) continue;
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
        href: `/projects/${r.project_id}/control?tab=rfis`,
      });
    }
  }
  for (const s of listAllSubmittals()) {
    if (!isProjectVisibleTo(session, s.project_id)) continue;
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
        href: `/projects/${s.project_id}/control?tab=submittals`,
      });
    }
  }
  for (const c of listAllChangeOrders()) {
    if (!isProjectVisibleTo(session, c.project_id)) continue;
    if (
      c.number.toLowerCase().includes(query) ||
      c.title.toLowerCase().includes(query)
    ) {
      hits.push({
        type: "change_order",
        id: c.id,
        label: `${c.number} ${c.title}`,
        subtitle: c.status,
        href: `/projects/${c.project_id}/control?tab=changes`,
      });
    }
  }
  for (const p of listAllPunch()) {
    if (!isProjectVisibleTo(session, p.project_id)) continue;
    if (
      p.title.toLowerCase().includes(query) ||
      p.location.toLowerCase().includes(query)
    ) {
      hits.push({
        type: "punch",
        id: p.id,
        label: p.title,
        subtitle: p.location,
        href: `/projects/${p.project_id}/control?tab=punch`,
      });
    }
  }

  return hits.slice(0, limit);
}
