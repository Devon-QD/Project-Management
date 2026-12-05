import Link from "next/link";
import { Download, ShieldCheck, ShieldAlert } from "lucide-react";

import { FilterBar } from "@/components/filter-bar";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  auditFacets,
  queryAuditLog,
  verifyAuditLogChain,
} from "@/lib/audit/query";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { filterVisibleProjects } from "@/lib/permissions/project-acl";
import { persistenceDb } from "@/lib/persistence/sync";
import { cn } from "@/lib/utils";
import { AuditTable } from "@/modules/audit/audit-table";
import {
  AUDIT_PAGE_SIZE,
  auditQueryString,
  parseAuditParams,
  type AuditSearchParams,
} from "@/modules/audit/params";
import { requireSession } from "@/modules/auth/actions";
import { listProjects } from "@/modules/projects/store";

type Props = { searchParams: Promise<AuditSearchParams> };

async function projectNameMap(
  session: Awaited<ReturnType<typeof requireSession>>
): Promise<Record<string, string>> {
  const db = persistenceDb();
  const rows = db
    ? (
        await db.query<{ id: string; code: string; name: string }>(
          "SELECT id, code, name FROM projects"
        )
      ).rows
    : listProjects();
  return Object.fromEntries(
    filterVisibleProjects(session, rows).map((p) => [
      p.id,
      `${p.code} · ${p.name}`,
    ])
  );
}

const labelClass =
  "text-muted-foreground flex flex-col gap-1 text-[0.7rem] font-semibold tracking-wide uppercase";

export default async function SettingsAuditPage({ searchParams }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "audit.view", "/settings");

  const { filters, page } = parseAuditParams(await searchParams);
  const [{ rows, total }, facets, chain, projectNames] = await Promise.all([
    queryAuditLog(filters, page, AUDIT_PAGE_SIZE),
    auditFacets(),
    verifyAuditLogChain(),
    projectNameMap(session),
  ]);
  const pages = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE));
  const first = total === 0 ? 0 : (page - 1) * AUDIT_PAGE_SIZE + 1;
  const last = Math.min(total, page * AUDIT_PAGE_SIZE);
  const hasFilters = Object.values(filters).some(Boolean);

  return (
    <PageShell rhythm="loose" width="wide">
      <PageHeader
        title="Audit"
        description="Every change, login and event across EdgeProjects — append-only, hash-chained, stored in the database."
        backHref="/settings"
        crumbs={[{ label: "Settings", href: "/settings" }, { label: "Audit" }]}
      />

      <form method="get" action="/settings/audit">
        <FilterBar
          className="sm:items-end"
          trailing={
            <>
              {hasFilters ? (
                <Link
                  href="/settings/audit"
                  className={buttonVariants({ variant: "ghost", size: "sm" })}
                >
                  Clear
                </Link>
              ) : null}
              <button type="submit" className={buttonVariants({ size: "sm" })}>
                Apply
              </button>
            </>
          }
        >
          <label className={cn(labelClass, "min-w-[14rem] flex-1")}>
            Search
            <Input
              name="q"
              defaultValue={filters.q ?? ""}
              placeholder="Entity, user, value…"
              type="search"
            />
          </label>
          <label className={labelClass}>
            From
            <Input
              name="from"
              type="date"
              defaultValue={filters.from ?? ""}
              className="w-[9.5rem]"
            />
          </label>
          <label className={labelClass}>
            To
            <Input
              name="to"
              type="date"
              defaultValue={filters.to ?? ""}
              className="w-[9.5rem]"
            />
          </label>
          <label className={labelClass}>
            User
            <Select
              name="actor"
              defaultValue={filters.actor ?? ""}
              className="w-[11rem]"
            >
              <option value="">All users</option>
              <option value="system">System</option>
              {facets.actors.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </Select>
          </label>
          <label className={labelClass}>
            Module
            <Select
              name="module"
              defaultValue={filters.module ?? ""}
              className="w-[9.5rem]"
            >
              <option value="">All modules</option>
              {facets.modules.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
          </label>
          <label className={labelClass}>
            Entity
            <Select
              name="entity"
              defaultValue={filters.entityType ?? ""}
              className="w-[10rem]"
            >
              <option value="">All entities</option>
              {facets.entityTypes.map((m) => (
                <option key={m} value={m}>
                  {m.replace(/_/g, " ")}
                </option>
              ))}
            </Select>
          </label>
          <label className={labelClass}>
            Action
            <Select
              name="action"
              defaultValue={filters.action ?? ""}
              className="w-[11rem]"
            >
              <option value="">All actions</option>
              {facets.actions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
          </label>
          <label className={labelClass}>
            Project
            <Select
              name="project"
              defaultValue={filters.projectId ?? ""}
              className="w-[12rem]"
            >
              <option value="">All projects</option>
              {facets.projectIds.map((id) => (
                <option key={id} value={id}>
                  {projectNames[id] ?? id.slice(0, 8)}
                </option>
              ))}
            </Select>
          </label>
        </FilterBar>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <div className="flex items-center gap-3">
          <span className="text-muted-foreground tabular-nums">
            {total === 0
              ? "No events"
              : `${first}–${last} of ${total.toLocaleString()} events`}
          </span>
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-none px-2 py-0.5 text-xs font-medium",
              chain.ok
                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "bg-destructive/10 text-destructive"
            )}
            title="SHA-256 hash chain over every audit_log row"
          >
            {chain.ok ? (
              <ShieldCheck className="size-3.5" />
            ) : (
              <ShieldAlert className="size-3.5" />
            )}
            {chain.ok
              ? `Chain verified · ${chain.checked.toLocaleString()} rows`
              : "Chain broken"}
          </span>
        </div>
        <a
          href={`/api/admin/audit/export${auditQueryString(filters)}`}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <Download aria-hidden />
          Export CSV
        </a>
      </div>

      <AuditTable rows={rows} projectNames={projectNames} />

      {pages > 1 ? (
        <nav
          className="flex items-center justify-end gap-2 text-sm"
          aria-label="Audit pages"
        >
          <Link
            aria-disabled={page <= 1}
            href={`/settings/audit${auditQueryString(filters, page - 1)}`}
            className={cn(
              buttonVariants({ variant: "outline", size: "sm" }),
              page <= 1 && "pointer-events-none opacity-50"
            )}
          >
            Previous
          </Link>
          <span className="text-muted-foreground tabular-nums">
            Page {page} of {pages}
          </span>
          <Link
            aria-disabled={page >= pages}
            href={`/settings/audit${auditQueryString(filters, page + 1)}`}
            className={cn(
              buttonVariants({ variant: "outline", size: "sm" }),
              page >= pages && "pointer-events-none opacity-50"
            )}
          >
            Next
          </Link>
        </nav>
      ) : null}
    </PageShell>
  );
}
