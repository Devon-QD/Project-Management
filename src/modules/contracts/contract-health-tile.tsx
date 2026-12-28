import Link from "next/link";
import type { ReactNode } from "react";

import {
  densePadClass,
  floatHoverClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { humanizeRuleKey } from "@/modules/contracts/contract-register-cards";
import { calendarDaysBetween, todayIsoAst } from "@/modules/contracts/calendar";
import type { ContractHealth } from "@/modules/contracts/health";

const claimsHref = (projectId: string) => `/projects/${projectId}/claims`;
const contractHref = (projectId: string) => `/projects/${projectId}/contract`;

export function ContractHealthTile({
  projectId,
  health,
}: {
  projectId: string;
  health: ContractHealth;
}) {
  if (!health.hasContract) {
    return (
      <Surface href={contractHref(projectId)} projectId={projectId}>
        <p className="text-base font-semibold">Contract</p>
        <p className="text-muted-foreground mt-2 text-sm">
          No FIDIC contract yet. <span className="text-primary dark:text-brand font-medium">Set up contract</span>
        </p>
      </Surface>
    );
  }

  const today = todayIsoAst();
  const href = health.landingHref ?? claimsHref(projectId);

  return (
    <Surface href={href} projectId={projectId}>
      <h3 className="flex items-baseline justify-between gap-3 text-base font-semibold">
        Contract
        <span className="text-primary dark:text-brand text-sm font-medium">
          {health.ourSide === "employer"
            ? "Payments and variations"
            : health.ourSide === "engineer"
              ? "Waiting on us"
              : "Claims and notices"}
        </span>
      </h3>
      <dl className="mt-3 grid gap-2 text-sm">
        <Row label="Next for us">
          {health.nextOurs[0] ? (
            <>
              {humanizeRuleKey(health.nextOurs[0].rule_key)}{" "}
              <DeadlineChip
                due={health.nextOurs[0].due_date}
                today={today}
                ours
                consequence={health.nextOurs[0].consequence}
              />
            </>
          ) : (
            "Nothing open"
          )}
        </Row>
        <Row label="Claims near their time bar">
          <span className={cn("tabular-nums", health.claimsAtRisk > 0 && "text-destructive font-semibold")}>
            {health.claimsAtRisk}
          </span>
        </Row>
        <Row label="Contract completion">
          {health.daysToCompletion == null
            ? "No date"
            : health.daysToCompletion < 0
              ? `${-health.daysToCompletion} days ago`
              : `in ${health.daysToCompletion} days`}
        </Row>
        {health.certified != null ? (
          <Row label="Certified and paid">
            {Math.round(health.certified).toLocaleString("en-US")} / {Math.round(health.paid ?? 0).toLocaleString("en-US")}
          </Row>
        ) : null}
      </dl>
    </Surface>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground shrink-0">{label}</dt>
      <dd className="min-w-0 truncate tabular-nums">{children}</dd>
    </div>
  );
}

function Surface({
  children,
  href,
  projectId,
}: {
  children: ReactNode;
  href: string;
  projectId: string;
}) {
  return (
    <Link
      href={href}
      data-slot="contract-health-tile"
      aria-label={`Contract health for project ${projectId} — open claims register`}
      className="focus-visible:ring-ring block h-full min-w-0 focus-visible:ring-2 focus-visible:outline-none"
    >
      <div
        className={cn(
          floatSurfaceClass,
          densePadClass,
          floatHoverClass,
          "h-full min-w-0 overflow-hidden p-5"
        )}
      >
        {children}
      </div>
    </Link>
  );
}

function DeadlineChip({
  due,
  today,
  ours,
  consequence,
}: {
  due: string;
  today: string;
  ours?: boolean;
  consequence?: string | null;
}) {
  const left = calendarDaysBetween(today, due);
  const tone =
    left < 0
      ? "text-destructive"
      : left <= 3
        ? "text-destructive font-bold"
        : left <= 14
          ? "text-amber-700 dark:text-amber-400"
          : "text-muted-foreground";
  return (
    <span className={cn("tabular-nums", tone)}>
      {left < 0 ? "missed" : `in ${left} days`}
      {ours && consequence === "time_bar" ? " · bar" : ""}
    </span>
  );
}
