import Link from "next/link";

import { KpiTile } from "@/components/kpi-tile";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { formatMoney } from "@/lib/format";
import { reloadLiveSessionLists } from "@/lib/live/session-lists";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import { PortfolioTable } from "@/modules/portfolio/portfolio-table";
import { portfolioRows, portfolioTotals } from "@/modules/portfolio/portfolio";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function PortfolioPage() {
  ensureDemoSeed();
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "budget.view", "/projects");
  await reloadLiveSessionLists();
  const rows = portfolioRows(session);
  const t = portfolioTotals(rows);
  const gap = t.forecast - t.budget;

  return (
    <PageShell>
      <PageHeader
        title="Portfolio"
        description="Every active project in one place: progress, money and what is waiting for a decision."
        backHref="/projects"
      />
      <div className="grid min-w-0 grid-cols-2 gap-4 lg:grid-cols-5" data-testid="portfolio-kpis">
        <KpiTile
          label="Projects needing attention"
          value={`${t.inTrouble} of ${t.projects}`}
          comparison="At risk or delayed"
        />
        <KpiTile
          label="Forecast cost"
          value={formatMoney(t.forecast)}
          comparison={
            t.budget === 0
              ? "No budgets entered"
              : gap > 0
                ? `${formatMoney(gap)} over a budget of ${formatMoney(t.budget)}`
                : `${formatMoney(-gap)} under a budget of ${formatMoney(t.budget)}`
          }
        />
        <KpiTile
          label="Waiting for a decision"
          value={String(t.decisions)}
          comparison={t.decisions ? formatMoney(t.decisionValue) : "Nothing waiting"}
          href={t.decisions ? "/procurement/approvals" : undefined}
        />
        <KpiTile label="Open claims, likely value" value={formatMoney(t.claims)} />
        <KpiTile
          label="Late deliveries"
          value={String(t.lateDeliveries)}
          href={t.lateDeliveries ? "/procurement/deliveries" : undefined}
        />
      </div>
      {rows.length ? (
        <PortfolioTable rows={rows} />
      ) : (
        <p className="text-muted-foreground text-sm">
          No active projects yet.{" "}
          <Link href="/projects" className="underline">
            Go to Projects
          </Link>
        </p>
      )}
    </PageShell>
  );
}
