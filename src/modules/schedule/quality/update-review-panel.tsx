"use client";

import type { ReactNode } from "react";

import { CheckList, fmtCheckDate } from "@/modules/schedule/quality/check-list";
import type { ReviewTask, UpdateReview } from "@/modules/schedule/quality/types";

const name = (t: ReviewTask) => `${t.wbs ? `${t.wbs} ` : ""}${t.name}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function shiftText(days: number | null): string {
  if (days == null || days === 0) return "no change";
  return days > 0 ? `${plural(days, "day")} later` : `${plural(-days, "day")} earlier`;
}

function Section({
  title,
  count,
  shown,
  tone,
  children,
  testId,
}: {
  title: string;
  count: number;
  shown: number;
  tone?: "warn";
  children: ReactNode;
  testId: string;
}) {
  if (!count) return null;
  return (
    <div data-review-section={testId}>
      <p className={tone === "warn" ? "font-semibold text-red-700 dark:text-red-400" : "font-semibold"}>
        {title} ({count})
      </p>
      <ul className="mt-0.5 space-y-0.5">{children}</ul>
      {count > shown ? <p className="text-muted-foreground">and {count - shown} more</p> : null}
    </div>
  );
}

/**
 * What an update changed, for the reviewer: finish, critical path, float,
 * rewritten actual dates, progress, durations, links, constraints, then the
 * 14 checks with their status before the update.
 */
export function UpdateReviewPanel({ review, onReveal }: { review: UpdateReview; onReveal?: (taskId: string) => void }) {
  const first = !review.checksBefore;
  const linkTotal = review.links.added + review.links.removed + review.links.changed;
  const consTotal = review.constraints.added + review.constraints.removed + review.constraints.changed;
  return (
    <div className="space-y-3 text-xs" data-update-review>
      {first ? (
        <p className="text-muted-foreground">
          The project had no tasks before this import, so there is nothing to compare. These are the checks on the
          imported schedule.
        </p>
      ) : (
        <div className="space-y-2">
          <p>
            Forecast finish {fmtCheckDate(review.finishBefore)} → <strong>{fmtCheckDate(review.finishAfter)}</strong> (
            <span
              className={
                (review.finishShiftDays ?? 0) > 0
                  ? "text-destructive"
                  : (review.finishShiftDays ?? 0) < 0
                    ? "text-emerald-700 dark:text-emerald-400"
                    : undefined
              }
            >
              {shiftText(review.finishShiftDays)}
            </span>
            ) · critical tasks {review.criticalBefore} → {review.criticalAfter}
            {review.statusDateBefore && review.statusDateBefore !== review.statusDateAfter
              ? ` · status date ${fmtCheckDate(review.statusDateBefore)} → ${fmtCheckDate(review.statusDateAfter)}`
              : ""}
          </p>
          <Section
            title="Actual dates changed after the fact"
            count={review.actualsChangedCount}
            shown={review.actualsChanged.length}
            tone="warn"
            testId="actuals"
          >
            {review.actualsChanged.map((t, i) => (
              <li key={`${t.id}-${t.field}-${i}`}>
                {name(t)}: actual {t.field} {fmtCheckDate(t.before)} → {t.after ? fmtCheckDate(t.after) : "cleared"}
              </li>
            ))}
          </Section>
          <Section
            title="Progress went backwards"
            count={review.progressBackCount}
            shown={review.progressBack.length}
            tone="warn"
            testId="progress-back"
          >
            {review.progressBack.map((t) => (
              <li key={t.id}>
                {name(t)}: {t.before}% → {t.after}%
              </li>
            ))}
          </Section>
          <Section title="Joined the critical path" count={review.becameCriticalCount} shown={review.becameCritical.length} testId="became-critical">
            {review.becameCritical.map((t) => (
              <li key={t.id}>
                {onReveal ? (
                  <button type="button" className="hover:underline" onClick={() => onReveal(t.id)}>
                    {name(t)}
                  </button>
                ) : (
                  name(t)
                )}
              </li>
            ))}
          </Section>
          <Section title="Left the critical path" count={review.leftCriticalCount} shown={review.leftCritical.length} testId="left-critical">
            {review.leftCritical.map((t) => (
              <li key={t.id}>{name(t)}</li>
            ))}
          </Section>
          <Section title="Lost 5 or more days of float" count={review.floatErodedCount} shown={review.floatEroded.length} testId="float">
            {review.floatEroded.map((t) => (
              <li key={t.id}>
                {name(t)}: {t.before} → {t.after} working days
              </li>
            ))}
          </Section>
          <Section title="Durations changed" count={review.durationChangedCount} shown={review.durationChanged.length} testId="durations">
            {review.durationChanged.map((t) => (
              <li key={t.id}>
                {name(t)}: {t.before} → {t.after} working days
              </li>
            ))}
          </Section>
          <Section title="Links changed" count={linkTotal} shown={review.links.items.length} testId="links">
            {review.links.items.map((l, i) => (
              <li key={`${l.pred}-${l.succ}-${i}`}>
                {l.pred} → {l.succ}: {l.what}
              </li>
            ))}
          </Section>
          <Section title="Constraints changed" count={consTotal} shown={review.constraints.items.length} testId="constraints">
            {review.constraints.items.map((t) => (
              <li key={t.id}>
                {name(t)}: {t.before ?? "none"} → {t.after ?? "none"}
              </li>
            ))}
          </Section>
        </div>
      )}
      <CheckList report={review.checks} before={review.checksBefore} onReveal={onReveal} />
    </div>
  );
}
