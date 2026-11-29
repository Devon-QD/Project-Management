"use client";

import { useState, useTransition } from "react";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatIsoDate } from "@/lib/format";
import { howManyByDateAction } from "@/modules/insights/actions";
import type { ProjectInsights } from "@/modules/insights/build";
import {
  BurnupChart,
  CfdChart,
  FinishHistogram,
  ThroughputBars,
} from "@/modules/insights/charts";
import {
  FORECAST_DISCLAIMER,
  FORECAST_EMPTY_BACKLOG,
  FORECAST_EMPTY_HISTORY,
  plainLanguageFinish,
  percentileLabel,
} from "@/modules/insights/copy";
import type { PercentileKey } from "@/modules/insights/types";

const P_KEYS: PercentileKey[] = ["p50", "p70", "p85", "p95"];

type Props = {
  insights: ProjectInsights;
};

export function InsightsPanel({ insights }: Props) {
  const [targetDate, setTargetDate] = useState("");
  const [byDateSummary, setByDateSummary] = useState<string | null>(null);
  const [byDateError, setByDateError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function runByDate() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
      setByDateError("Pick a calendar date (YYYY-MM-DD).");
      return;
    }
    setByDateError(null);
    startTransition(async () => {
      const res = await howManyByDateAction({
        projectId: insights.projectId,
        targetDate,
      });
      if (!res.ok) {
        setByDateSummary(null);
        setByDateError(
          res.error === "insufficient_history"
            ? FORECAST_EMPTY_HISTORY
            : "Could not run that forecast."
        );
        return;
      }
      setByDateSummary(res.summary);
    });
  }

  return (
    <div className="flex flex-col gap-8" data-testid="project-insights">
      <header className="space-y-2">
        <h2 className="text-lg font-semibold">Forecast · throughput</h2>
        <p className="text-muted-foreground max-w-3xl text-sm">
          {FORECAST_DISCLAIMER}
        </p>
        <p className="text-muted-foreground text-xs">
          As of {formatIsoDate(insights.asOf)} · last {insights.weeksWindow}{" "}
          weeks · {insights.remaining} open leaf tasks ·{" "}
          {insights.completedTotal} completions in window
        </p>
      </header>

      <section className="space-y-3" aria-labelledby="throughput-heading">
        <h3 id="throughput-heading" className="text-sm font-semibold">
          Weekly completions
        </h3>
        <ThroughputBars weekly={insights.weekly} />
      </section>

      {!insights.historyOk ? (
        <EmptyState
          title="Not enough history yet"
          description={FORECAST_EMPTY_HISTORY}
        />
      ) : (
        <>
          <section className="space-y-3" aria-labelledby="mc-heading">
            <h3 id="mc-heading" className="text-sm font-semibold">
              When will the remaining work clear?
            </h3>
            {insights.remaining === 0 ? (
              <p className="text-muted-foreground text-sm">
                {FORECAST_EMPTY_BACKLOG}
              </p>
            ) : insights.monteCarlo ? (
              <div className="grid gap-4 lg:grid-cols-2">
                <ul className="space-y-2 text-sm">
                  {P_KEYS.map((key) => (
                    <li key={key} className="border-border border-l-2 pl-3">
                      <div className="font-medium">{percentileLabel(key)}</div>
                      <p className="text-muted-foreground">
                        {plainLanguageFinish(
                          key,
                          insights.monteCarlo!.percentiles[key],
                          insights.monteCarlo!.finishDates[key],
                          insights.remaining
                        )}
                      </p>
                    </li>
                  ))}
                  <li className="text-muted-foreground text-xs">
                    {insights.monteCarlo.sims.toLocaleString()} simulations ·
                    sampling weekly completions with replacement
                  </li>
                </ul>
                <FinishHistogram bins={insights.histogram} />
              </div>
            ) : null}
          </section>

          <section className="space-y-3" aria-labelledby="bydate-heading">
            <h3 id="bydate-heading" className="text-sm font-semibold">
              How many by a date?
            </h3>
            <p className="text-muted-foreground text-sm">
              Reverse the model: given a target date, how many task completions
              do simulations expect by then?
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">Target date</span>
                <Input
                  type="date"
                  value={targetDate}
                  onChange={(e) => setTargetDate(e.target.value)}
                  className="rounded-none"
                />
              </label>
              <Button
                type="button"
                size="sm"
                className="rounded-none"
                disabled={pending}
                onClick={runByDate}
              >
                {pending ? "Running…" : "Run 10k sims"}
              </Button>
            </div>
            {byDateError ? (
              <p className="text-destructive text-sm">{byDateError}</p>
            ) : null}
            {byDateSummary ? (
              <p className="text-sm">{byDateSummary}</p>
            ) : null}
          </section>
        </>
      )}

      <section className="space-y-3" aria-labelledby="burnup-heading">
        <h3 id="burnup-heading" className="text-sm font-semibold">
          Burnup (task count)
        </h3>
        <p className="text-muted-foreground text-sm">
          Scope versus cumulative completions over time
          {insights.historyOk
            ? " · dashed lines are optional P50 / P85 throughput overlays"
            : ""}
          .
        </p>
        <BurnupChart points={insights.burnup} />
      </section>

      <section className="space-y-3" aria-labelledby="cfd-heading">
        <h3 id="cfd-heading" className="text-sm font-semibold">
          Cumulative flow
        </h3>
        <p className="text-muted-foreground text-sm">
          Stacked area by board status each day, rebuilt from{" "}
          <code className="text-xs">task_status_events</code>.
        </p>
        <CfdChart points={insights.cfd} />
      </section>
    </div>
  );
}
