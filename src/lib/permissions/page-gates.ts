import type { SessionPayload } from "@/lib/auth/session";
import { hasPermission } from "@/lib/permissions/check";
import { sessionIsAdmin } from "@/lib/permissions/session-roles";

/** Marks a page only an Admin may open, whatever the role table says. */
export const ADMIN_ONLY = "admin-only";

export type PageGate = { route: string; permission: string; fallback?: string };

/**
 * Who may open which page of the signed-in app, and where everyone else goes.
 *
 * Each page still checks for itself. This list lets the app layout answer a
 * full page load (a typed address, a bookmark, a refresh) before anything is
 * sent: under a loading.tsx a page's own redirect() arrives after the response
 * has started, and the browser shows "Application error" for a second first.
 * page-gates.test.ts fails when a page and its line here differ.
 *
 * A fixed name comes before `[id]` in the same place: the first match counts.
 */
export const PAGE_GATES: readonly PageGate[] = [
  { route: "/admin/roles", permission: "roles.view", fallback: "/settings" },
  { route: "/admin/users", permission: "users.view", fallback: "/settings" },
  { route: "/directory", permission: "directory.view" },
  { route: "/directory/deleted", permission: "directory.manage" },
  { route: "/directory/[id]", permission: "directory.view" },
  { route: "/masters", permission: "schedule.view" },
  { route: "/masters/new", permission: "schedule.manage", fallback: "/masters" },
  { route: "/masters/[id]", permission: "schedule.view", fallback: "/masters" },
  { route: "/masters/[id]/edit", permission: "schedule.manage", fallback: "/masters" },
  { route: "/portfolio", permission: "budget.view", fallback: "/projects" },
  { route: "/procurement/approvals", permission: "procurement.approve", fallback: "/procurement" },
  { route: "/procurement/dashboard", permission: "procurement.view" },
  { route: "/procurement/deliveries", permission: "procurement.view" },
  { route: "/procurement/orders", permission: "procurement.view" },
  { route: "/procurement/orders/[id]", permission: "procurement.view" },
  { route: "/procurement/requests", permission: "procurement.view" },
  { route: "/procurement/suppliers", permission: "directory.view" },
  { route: "/procurement/suppliers/[id]", permission: "directory.view" },
  { route: "/projects", permission: "projects.view" },
  { route: "/projects/new", permission: "projects.create" },
  { route: "/projects/[id]", permission: "projects.view" },
  { route: "/projects/[id]/budget", permission: "budget.view" },
  { route: "/projects/[id]/claims", permission: "claims.view" },
  { route: "/projects/[id]/claims/[claimId]", permission: "claims.view" },
  { route: "/projects/[id]/contract", permission: "contracts.view" },
  { route: "/projects/[id]/contract/print", permission: "contracts.export" },
  { route: "/projects/[id]/control", permission: "projects.view" },
  { route: "/projects/[id]/cost", permission: "budget.view" },
  { route: "/projects/[id]/disputes", permission: "disputes.view" },
  { route: "/projects/[id]/documents", permission: "documents.view" },
  { route: "/projects/[id]/field", permission: "field.view" },
  { route: "/projects/[id]/field/calendar", permission: "schedule.view" },
  { route: "/projects/[id]/field/daily-logs", permission: "field.view" },
  { route: "/projects/[id]/field/photos", permission: "field.view" },
  { route: "/projects/[id]/field/punch", permission: "punch.view" },
  { route: "/projects/[id]/field/timesheets", permission: "field.view" },
  { route: "/projects/[id]/insights", permission: "tasks.view" },
  { route: "/projects/[id]/payments", permission: "certificates.view" },
  { route: "/projects/[id]/procurement", permission: "procurement.view" },
  { route: "/projects/[id]/reports", permission: "reports.view" },
  { route: "/projects/[id]/roadmap", permission: "projects.view" },
  { route: "/projects/[id]/schedule", permission: "schedule.view" },
  { route: "/projects/[id]/settings", permission: "projects.view" },
  { route: "/projects/[id]/taking-over", permission: "contracts.view" },
  { route: "/projects/[id]/tasks", permission: "tasks.view" },
  { route: "/projects/[id]/tasks/board", permission: "tasks.view" },
  { route: "/projects/[id]/tasks/dependencies", permission: "tasks.view" },
  { route: "/projects/[id]/tasks/workload", permission: "tasks.view" },
  { route: "/projects/[id]/team", permission: "projects.view" },
  { route: "/roadmap", permission: "projects.view" },
  { route: "/settings/audit", permission: "audit.view", fallback: "/settings" },
  { route: "/settings/audit/chain", permission: "audit.manage", fallback: "/settings/audit" },
  { route: "/settings/cost-codes", permission: "budget.view", fallback: "/settings" },
  { route: "/settings/custom-fields", permission: "schedule.view", fallback: "/settings" },
  { route: "/settings/email", permission: "email_settings.manage" },
  { route: "/settings/extend", permission: "projects.view", fallback: "/settings" },
  { route: "/settings/import-export", permission: "schedule.view", fallback: "/settings" },
  { route: "/settings/organization", permission: "settings.manage", fallback: "/settings" },
  { route: "/settings/scale", permission: "projects.view", fallback: "/settings" },
  { route: "/settings/security", permission: "settings.manage", fallback: "/settings" },
  { route: "/settings/updates", permission: ADMIN_ONLY, fallback: "/settings" },
];

function matches(route: string, pathname: string): boolean {
  const want = route.split("/");
  const got = pathname.replace(/\/+$/, "").split("/");
  return want.length === got.length && want.every((part, i) => part.startsWith("[") || part === got[i]);
}

export function pageGate(pathname: string): PageGate | undefined {
  return PAGE_GATES.find((gate) => matches(gate.route, pathname));
}

/** Where to send this person instead of `pathname`; null when they may open it. */
export function pageRedirect(session: SessionPayload, pathname: string): string | null {
  const gate = pageGate(pathname);
  if (!gate) return null;
  const allowed =
    gate.permission === ADMIN_ONLY ? sessionIsAdmin(session) : hasPermission(session, gate.permission);
  return allowed ? null : (gate.fallback ?? "/");
}
