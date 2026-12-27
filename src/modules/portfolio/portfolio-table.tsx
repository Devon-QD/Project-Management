import Link from "next/link";

import { HealthBadge } from "@/components/health-badge";
import { ProgressFill, kpiHealthToKey } from "@/components/progress-fill";
import { formatMoney } from "@/lib/format";
import type { PortfolioRow } from "@/modules/portfolio/portfolio";

/** One row per project; stacks into cards on a phone. */
export function PortfolioTable({ rows }: { rows: PortfolioRow[] }) {
  return (
    <>
      <div className="hidden overflow-x-auto rounded-lg border md:block">
        <table className="w-full text-left text-sm" data-testid="portfolio-table">
          <thead className="bg-muted/50 text-xs">
            <tr>
              <th className="p-3 font-medium">Project</th>
              <th className="p-3 font-medium">Status</th>
              <th className="p-3 font-medium">Complete</th>
              <th className="p-3 text-right font-medium">Budget</th>
              <th className="p-3 text-right font-medium">Committed</th>
              <th className="p-3 text-right font-medium">Forecast</th>
              <th className="p-3 text-right font-medium">Claims</th>
              <th className="p-3 font-medium">Waiting</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r) => (
              <tr key={r.id} className="align-top">
                <td className="p-3">
                  <Link href={`/projects/${r.id}`} className="font-medium hover:underline">
                    {r.name}
                  </Link>
                  <p className="text-muted-foreground text-xs">{r.code}</p>
                </td>
                <td className="p-3">
                  <HealthBadge health={kpiHealthToKey(r.health)} />
                  {r.reason ? <p className="text-muted-foreground mt-1 max-w-48 text-xs">{r.reason}</p> : null}
                </td>
                <td className="w-32 p-3">
                  <ProgressFill value={r.pct} layout="inline" label={`${r.name} complete`} />
                </td>
                <Money value={r.cost?.budget} />
                <Money value={r.cost?.committed} />
                <td className="p-3 text-right tabular-nums">
                  <Forecast cost={r.cost} />
                </td>
                <Money value={r.claims} />
                <td className="p-3">
                  <Waiting row={r} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-3 md:hidden">
        {rows.map((r) => (
          <li key={r.id} className="bg-card space-y-3 rounded-lg border p-4 text-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link href={`/projects/${r.id}`} className="font-medium hover:underline">
                  {r.name}
                </Link>
                <p className="text-muted-foreground text-xs">{r.reason ?? r.code}</p>
              </div>
              <HealthBadge health={kpiHealthToKey(r.health)} />
            </div>
            <ProgressFill value={r.pct} layout="inline" label={`${r.name} complete`} />
            {r.cost ? (
              <dl className="grid grid-cols-2 gap-2">
                <div>
                  <dt className="text-muted-foreground text-xs">Budget</dt>
                  <dd className="tabular-nums">{formatMoney(r.cost.budget)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">Forecast</dt>
                  <dd className="tabular-nums">
                    <Forecast cost={r.cost} />
                  </dd>
                </div>
              </dl>
            ) : null}
            <Waiting row={r} />
          </li>
        ))}
      </ul>
    </>
  );
}

function Money({ value }: { value: number | null | undefined }) {
  return <td className="p-3 text-right tabular-nums">{value == null ? "—" : formatMoney(value)}</td>;
}

function Forecast({ cost }: { cost: PortfolioRow["cost"] }) {
  if (!cost) return "—";
  const over = cost.budget > 0 ? cost.forecast - cost.budget : 0;
  return (
    <>
      {formatMoney(cost.forecast)}
      {over > 0 ? (
        <span className="text-destructive block text-xs font-medium">{formatMoney(over)} over</span>
      ) : null}
    </>
  );
}

function Waiting({ row }: { row: PortfolioRow }) {
  const items = [
    row.approvals.count
      ? {
          href: "/procurement/approvals",
          text: `${row.approvals.count} order${row.approvals.count === 1 ? "" : "s"} to approve`,
        }
      : null,
    row.changes.count
      ? {
          href: `/projects/${row.id}/control?tab=changes`,
          text: `${row.changes.count} change order${row.changes.count === 1 ? "" : "s"} to decide`,
        }
      : null,
    row.lateDeliveries
      ? {
          href: "/procurement/deliveries",
          text: `${row.lateDeliveries} late deliver${row.lateDeliveries === 1 ? "y" : "ies"}`,
        }
      : null,
    row.overdue
      ? {
          href: `/projects/${row.id}/tasks`,
          text: `${row.overdue} overdue task${row.overdue === 1 ? "" : "s"}`,
        }
      : null,
  ].filter((x) => x != null);
  if (!items.length) return <span className="text-muted-foreground text-xs">Nothing</span>;
  return (
    <ul className="space-y-1 text-xs">
      {items.map((i) => (
        <li key={i.text}>
          <Link href={i.href} className="hover:underline">
            {i.text}
          </Link>
        </li>
      ))}
    </ul>
  );
}
