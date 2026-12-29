import Link from "next/link";

import { formatIsoDate } from "@/lib/format";
import {
  densePadClass,
  floatHoverClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { calendarDaysBetween } from "@/modules/contracts/calendar";
import type {
  ContractClaim,
  ContractDeadline,
  ContractNotice,
} from "@/modules/contracts/store";
import { StatusChip } from "@/components/status-chip";

export function humanizeRuleKey(ruleKey: string) {
  return ruleKey
    .replace(/^claim\./, "")
    .replace(/\./g, " · ")
    .replace(/_/g, " ");
}

export function ClaimCard({
  projectId,
  claim,
  deadline,
  today,
}: {
  projectId: string;
  claim: ContractClaim;
  deadline?: ContractDeadline | null;
  today: string;
}) {
  const href = `/projects/${projectId}/claims/${claim.id}`;
  const left = deadline ? calendarDaysBetween(today, deadline.due_date) : null;

  return (
    <Link
      href={href}
      data-slot="fidic-claim-card"
      aria-label={`${claim.number}: ${claim.event_summary}`}
      className="focus-visible:ring-ring block focus-visible:ring-2 focus-visible:outline-none"
    >
      <article
        className={cn(
          floatSurfaceClass,
          densePadClass,
          floatHoverClass,
          "p-2.5 sm:p-3"
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <span className="font-mono text-xs font-semibold tracking-wide">
            {claim.number}
          </span>
          {deadline ? (
            <DeadlineChip
              days={left ?? 0}
              ours={deadline.is_ours}
              consequence={deadline.consequence}
            />
          ) : (
            <span className="text-muted-foreground text-xs">—</span>
          )}
        </div>
        <p className="mt-1 line-clamp-2 text-xs leading-snug font-medium">
          {claim.event_summary}
        </p>
        <div className="text-muted-foreground mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
          <span className="tabular-nums">Aware {formatIsoDate(claim.aware_date)}</span>
          <StatusChip status={claim.status} />
        </div>
      </article>
    </Link>
  );
}

export function NoticeCard({
  projectId,
  notice,
}: {
  projectId: string;
  notice: ContractNotice;
}) {
  const href = notice.claim_id
    ? `/projects/${projectId}/claims/${notice.claim_id}`
    : `/projects/${projectId}/claims`;
  const body = notice.subject || notice.notice_type.replace(/_/g, " ");
  const when = formatIsoDate(notice.issued_at ?? notice.received_at);

  return (
    <Link
      href={href}
      data-slot="fidic-notice-card"
      aria-label={`Notice ${notice.number}: ${body}`}
      className="focus-visible:ring-ring block focus-visible:ring-2 focus-visible:outline-none"
    >
      <article
        className={cn(
          floatSurfaceClass,
          densePadClass,
          floatHoverClass,
          "p-2.5 sm:p-3"
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <span className="font-mono text-xs font-semibold tracking-wide">
            {notice.number}
          </span>
          <span className="text-muted-foreground text-xs capitalize">
            {notice.direction}
          </span>
        </div>
        <p className="mt-1 line-clamp-2 text-xs leading-snug font-medium">{body}</p>
        <div className="text-muted-foreground mt-1.5 flex justify-between text-xs">
          <span className="tabular-nums">{when}</span>
          <StatusChip status={notice.status} />
        </div>
      </article>
    </Link>
  );
}

export function DeadlineChip({
  days,
  ours,
  consequence,
}: {
  days: number;
  ours: boolean;
  consequence?: string | null;
}) {
  const label = days < 0 ? "Missed" : `${days}d`;
  const className =
    days < 0 || days <= 3
      ? "text-destructive font-semibold"
      : days <= 14
        ? "text-amber-700 dark:text-amber-400"
        : "text-emerald-700 dark:text-emerald-400";
  return (
    <span className={cn("shrink-0 text-xs tabular-nums", className)}>
      {label}
      {ours && consequence === "time_bar" ? " · bar" : ""}
    </span>
  );
}