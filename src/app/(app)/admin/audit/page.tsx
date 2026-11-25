import Link from "next/link";

import { FilterBar } from "@/components/filter-bar";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import {
  listAuditLogs,
  listAuthEvents,
  verifyAuditChain,
  type AuditActionFilter,
  type AuthEventFilter,
} from "@/lib/audit/store";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { cn } from "@/lib/utils";
import { requireSession } from "@/modules/auth/actions";

const AUTH_FILTERS: { id: AuthEventFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "logins", label: "Logins" },
  { id: "logouts", label: "Logouts" },
  { id: "suspicious", label: "Suspicious" },
];

const ACTIVITY_FILTERS: { id: AuditActionFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "changes", label: "Changes" },
  { id: "logouts", label: "Logouts" },
];

type Props = {
  searchParams: Promise<{ auth?: string; activity?: string }>;
};

function parseAuthFilter(value?: string): AuthEventFilter {
  if (value === "logins" || value === "logouts" || value === "suspicious") {
    return value;
  }
  return "all";
}

function parseActivityFilter(value?: string): AuditActionFilter {
  if (value === "changes" || value === "logouts") return value;
  return "all";
}

function hrefFor(auth: AuthEventFilter, activity: AuditActionFilter) {
  const params = new URLSearchParams();
  if (auth !== "all") params.set("auth", auth);
  if (activity !== "all") params.set("activity", activity);
  const q = params.toString();
  return q ? `/admin/audit?${q}` : "/admin/audit";
}

function filterLinkClass(active: boolean) {
  return cn(
    "rounded-md px-2 py-1 text-sm",
    active
      ? "bg-muted font-semibold text-foreground"
      : "text-muted-foreground hover:text-foreground"
  );
}

export default async function AdminAuditPage({ searchParams }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "audit.view", "/settings");

  const params = await searchParams;
  const authFilter = parseAuthFilter(params.auth);
  const activityFilter = parseActivityFilter(params.activity);

  const logs = listAuditLogs(session.org_id, 100, activityFilter);
  const events = listAuthEvents(100, authFilter);
  const chain = verifyAuditChain(session.org_id);

  return (
    <PageShell rhythm="loose">
      <PageHeader
        title="Audit"
        description="Append-only activity and auth events with hash-chain integrity."
        backHref="/settings"
        crumbs={[
          { label: "Settings", href: "/settings" },
          { label: "Audit" },
        ]}
      />

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Chain status</h2>
        <p className="text-muted-foreground text-sm">
          {chain.ok
            ? `Verified · ${chain.checked} audit rows`
            : `Broken chain · checked ${chain.checked}`}
        </p>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Activity log</h2>
        <FilterBar>
          {ACTIVITY_FILTERS.map((f) => (
            <Link
              key={f.id}
              href={hrefFor(authFilter, f.id)}
              className={filterLinkClass(activityFilter === f.id)}
            >
              {f.label}
            </Link>
          ))}
        </FilterBar>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b">
                <th className="py-2 pr-3">When</th>
                <th className="py-2 pr-3">Actor</th>
                <th className="py-2 pr-3">Action</th>
                <th className="py-2 pr-3">Entity</th>
                <th className="py-2 pr-3">IP</th>
              </tr>
            </thead>
            <tbody>
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-muted-foreground py-4">
                    No matching activity rows.
                  </td>
                </tr>
              ) : (
                logs.map((row) => (
                  <tr key={row.id} className="border-b align-top">
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {new Date(row.occurred_at).toLocaleString("en-TT", {
                        timeZone: "America/Port_of_Spain",
                      })}
                    </td>
                    <td className="py-2 pr-3">
                      {row.actor_name ?? "—"}
                      <div className="text-muted-foreground text-xs">
                        {row.actor_role}
                      </div>
                    </td>
                    <td className="py-2 pr-3 font-mono text-xs">{row.action}</td>
                    <td className="py-2 pr-3">
                      {row.entity_type}
                      {row.entity_label ? ` · ${row.entity_label}` : ""}
                    </td>
                    <td className="py-2 pr-3">{row.ip ?? "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Auth events</h2>
        <FilterBar>
          {AUTH_FILTERS.map((f) => (
            <Link
              key={f.id}
              href={hrefFor(f.id, activityFilter)}
              className={filterLinkClass(authFilter === f.id)}
            >
              {f.label}
            </Link>
          ))}
        </FilterBar>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b">
                <th className="py-2 pr-3">When</th>
                <th className="py-2 pr-3">Type</th>
                <th className="py-2 pr-3">Email</th>
                <th className="py-2 pr-3">Suspicious</th>
                <th className="py-2 pr-3">Reason</th>
              </tr>
            </thead>
            <tbody>
              {events.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-muted-foreground py-4">
                    No matching auth events.
                  </td>
                </tr>
              ) : (
                events.map((row) => (
                  <tr
                    key={row.id}
                    className={cn(
                      "border-b",
                      row.suspicious && "bg-destructive/10 text-destructive"
                    )}
                  >
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {new Date(row.occurred_at).toLocaleString("en-TT", {
                        timeZone: "America/Port_of_Spain",
                      })}
                    </td>
                    <td className="py-2 pr-3 font-mono text-xs">
                      {row.event_type}
                    </td>
                    <td className="py-2 pr-3">{row.email_attempted ?? "—"}</td>
                    <td className="py-2 pr-3">{row.suspicious ? "Yes" : "No"}</td>
                    <td className="py-2 pr-3">
                      {row.suspicious_reason ?? row.failure_reason ?? "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </PageShell>
  );
}
