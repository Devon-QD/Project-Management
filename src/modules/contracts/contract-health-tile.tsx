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
        <p className="text-muted-foreground text-[10px] font-bold tracking-[0.08em] uppercase">
          Contract health
        </p>
        <p className="mt-2 text-xs leading-snug">
          No FIDIC contract yet. Set up contract →
        </p>
      </Surface>
    );
  }

  const today = todayIsoAst();
  const href = health.landingHref ?? claimsHref(projectId);

  return (
    <Surface href={href} projectId={projectId}>
      <h3 className="text-muted-foreground text-[10px] font-bold tracking-[0.08em] uppercase">
        Contract health
      </h3>
      <div className="mt-2 flex min-w-0 items-baseline justify-between gap-2">
        <span
          className={cn(
            "font-heading min-w-0 truncate text-2xl font-extrabold tabular-nums sm:text-3xl",
            health.claimsAtRisk > 0 && "text-destructive"
          )}
        >
          {health.claimsAtRisk}
        </span>
        <span className="text-muted-foreground min-w-0 truncate text-[10px]">
          at time-bar risk
        </span>
      </div>
      <div className="text-muted-foreground mt-1 flex justify-between text-[10px] tabular-nums">
        <span>Completion</span>
        <span>
          {health.daysToCompletion == null
            ? "—"
            : `${health.daysToCompletion}d`}
        </span>
      </div>
      {health.nextOurs[0] ? (
        <p className="mt-2 line-clamp-1 text-[10px] leading-snug">
          <span className="text-muted-foreground">Next ours: </span>
          {humanizeRuleKey(health.nextOurs[0].rule_key)}{" "}
          <DeadlineChip
            due={health.nextOurs[0].due_date}
            today={today}
            ours
            consequence={health.nextOurs[0].consequence}
          />
        </p>
      ) : (
        <p className="text-muted-foreground mt-2 text-[10px]">
          No open ours deadlines
        </p>
      )}
      {health.certified != null ? (
        <div className="text-muted-foreground mt-1 flex justify-between text-[10px] tabular-nums">
          <span>Certified / paid</span>
          <span>
            {Math.round(health.certified)} / {Math.round(health.paid ?? 0)}
          </span>
        </div>
      ) : null}
      <p className="text-primary mt-2 text-[10px] font-semibold">
        {health.ourSide === "employer"
          ? "Payments & variations →"
          : health.ourSide === "engineer"
            ? "Awaiting our action →"
            : "Claims & notices →"}
      </p>
    </Surface>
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
          "h-full min-w-0 overflow-hidden p-2.5 sm:p-3"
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
      {left < 0 ? "missed" : `${left}d`}
      {ours && consequence === "time_bar" ? " · bar" : ""}
    </span>
  );
}
