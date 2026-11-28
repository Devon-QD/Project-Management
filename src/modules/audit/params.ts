import type { AuditFilters } from "@/lib/audit/query";

export const AUDIT_PAGE_SIZE = 50;

export type AuditSearchParams = Partial<
  Record<
    | "from"
    | "to"
    | "actor"
    | "module"
    | "entity"
    | "action"
    | "project"
    | "q"
    | "page",
    string | string[]
  >
>;

function one(v: string | string[] | undefined) {
  const s = Array.isArray(v) ? v[0] : v;
  return s?.trim() ? s.trim() : null;
}

export function parseAuditParams(sp: AuditSearchParams | URLSearchParams) {
  const get = (k: keyof AuditSearchParams) =>
    sp instanceof URLSearchParams ? one(sp.get(k) ?? undefined) : one(sp[k]);
  const filters: AuditFilters = {
    from: get("from"),
    to: get("to"),
    actor: get("actor"),
    module: get("module"),
    entityType: get("entity"),
    action: get("action"),
    projectId: get("project"),
    q: get("q"),
  };
  const page = Math.max(1, Number(get("page")) || 1);
  return { filters, page };
}

export function auditQueryString(filters: AuditFilters, page?: number) {
  const p = new URLSearchParams();
  const set = (k: string, v: string | null | undefined) => {
    if (v) p.set(k, v);
  };
  set("from", filters.from);
  set("to", filters.to);
  set("actor", filters.actor);
  set("module", filters.module);
  set("entity", filters.entityType);
  set("action", filters.action);
  set("project", filters.projectId);
  set("q", filters.q);
  if (page && page > 1) p.set("page", String(page));
  const s = p.toString();
  return s ? `?${s}` : "";
}
