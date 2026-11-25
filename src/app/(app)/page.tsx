import { Briefcase } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { HealthBadge } from "@/components/health-badge";
import { KpiTile } from "@/components/kpi-tile";
import { MoneyText } from "@/components/money-text";
import { PageHeader } from "@/components/page-header";
import { StatusPill } from "@/components/status-pill";
import { Button } from "@/components/ui/button";
import { APP_NAME, BASE_CURRENCY, TIMEZONE } from "@/lib/constants";

export default function PortfolioPage() {
  return (
    <div className="space-y-8 p-6">
      <PageHeader
        title="Portfolio"
        description={`${APP_NAME} foundation shell — design system Phase 0.3. Base ${BASE_CURRENCY} · ${TIMEZONE}.`}
        actions={
          <Button type="button" disabled>
            Create project
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile
          label="On track"
          value="0"
          comparison="No active projects yet"
          health="on_track"
        />
        <KpiTile
          label="At risk"
          value="0"
          health="at_risk"
          comparison="Waiting for Phase 1 data"
        />
        <KpiTile
          label="Contract value"
          value={<MoneyText amount={0} />}
          health="on_track"
        />
        <KpiTile
          label="Overdue tasks"
          value="0"
          health="on_track"
          trend="flat"
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <StatusPill status="not_started" />
        <StatusPill status="in_progress" />
        <StatusPill status="at_risk" />
        <StatusPill status="complete" />
        <HealthBadge health="on_track" />
        <HealthBadge health="at_risk" />
        <HealthBadge health="delayed" />
      </div>

      <EmptyState
        title="No projects yet"
        description="Projects land in Phase 1. This empty state is part of the design system."
        icon={<Briefcase className="size-6" aria-hidden />}
        action={
          <Button type="button" disabled>
            Create project
          </Button>
        }
      />
    </div>
  );
}
