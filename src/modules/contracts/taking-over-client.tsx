"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { formatIsoDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ProgressFill } from "@/components/progress-fill";
import {
  densePadClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  calendarDaysBetween,
  todayIsoAst,
} from "@/modules/contracts/calendar";
import {
  applyTakingOverAction,
  issuePerformanceCertAction,
  issueTocAction,
} from "@/modules/contracts/actions";
import type {
  ContractCompletionEvent,
  ContractDnp,
  ProjectContract,
} from "@/modules/contracts/store";
import { statusLabel } from "@/lib/status-label";

export function TakingOverClient({
  projectId,
  events,
  dnps,
}: {
  projectId: string;
  contract: ProjectContract;
  events: ContractCompletionEvent[];
  dnps: ContractDnp[];
}) {
  const [pending, start] = useTransition();
  const today = todayIsoAst();

  return (
    <div className="space-y-6" data-slot="fidic-phase3-completion">
      <section className={cn(floatSurfaceClass, densePadClass, "space-y-3")}>
        <h3 className="text-sm font-semibold">Taking-over (Cl. 10.1)</h3>
        <p className="text-muted-foreground text-xs">
          Calendar days. Apply, then issue the Taking-Over Certificate. That
          starts DNP. Mark project complete (all live tasks done) issues TOC
          and starts this clock without rewriting stored dates.
        </p>
        <form
          className="flex max-w-lg flex-wrap items-end gap-2"
          action={(fd) =>
            start(async () => {
              const res = await applyTakingOverAction(projectId, fd);
              if (!res.ok) toast.error(res.error);
            })
          }
        >
          <div>
            <Label htmlFor="applied_at">Applied</Label>
            <Input id="applied_at" name="applied_at" type="date" defaultValue={today} required />
          </div>
          <Button type="submit" disabled={pending} size="sm">
            Record application
          </Button>
        </form>
        <ul className="space-y-2 text-sm">
          {events.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-2 border-b py-2">
              <span>
                {e.number} · Cl. {e.clause_ref} · {statusLabel(e.status)}
                {e.applied_at ? ` · applied ${formatIsoDate(e.applied_at)}` : ""}
                {e.issued_at ? ` · TOC ${formatIsoDate(e.issued_at)}` : ""}
              </span>
              {e.status === "applied" ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const res = await issueTocAction(projectId, e.id);
                      if (!res.ok) toast.error(res.error);
                    })
                  }
                >
                  Issue TOC
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <section className={cn(floatSurfaceClass, densePadClass, "space-y-3")}>
        <h3 className="text-sm font-semibold">Defects Notification Period (Cl. 11)</h3>
        <p className="text-muted-foreground text-xs">
          Clock starts at TOC. Performance Certificate due after DNP expiry (calendar days).
        </p>
        <ul className="space-y-2 text-sm">
          {dnps.length === 0 ? (
            <li className="text-muted-foreground">No DNP until a TOC is issued.</li>
          ) : (
            dnps.map((d) => {
              const elapsed = Math.max(
                0,
                calendarDaysBetween(d.start_date, today)
              );
              const pct = d.duration_days
                ? Math.min(100, Math.round((elapsed / d.duration_days) * 100))
                : 0;
              return (
              <li key={d.id} className="flex flex-wrap items-center gap-2 border-b py-2">
                <span>
                  Cl. {d.clause_ref} · {statusLabel(d.status)} · {formatIsoDate(d.start_date)} → {formatIsoDate(d.expires_at)} (
                  {d.duration_days} d)
                  {d.performance_cert_due_at
                    ? ` · PC due ${formatIsoDate(d.performance_cert_due_at)}`
                    : ""}
                </span>
                <div className="min-w-[140px] flex-1" data-testid={`dnp-progress-${d.id}`}>
                  <ProgressFill
                    value={pct}
                    layout="inline"
                    label="DNP elapsed"
                  />
                </div>
                {d.status !== "certified" ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const res = await issuePerformanceCertAction(projectId, d.id);
                        if (!res.ok) toast.error(res.error);
                      })
                    }
                  >
                    Issue Performance Certificate
                  </Button>
                ) : (
                  <span className="text-muted-foreground text-xs">
                    PC {formatIsoDate(d.performance_cert_issued_at)}
                  </span>
                )}
              </li>
              );
            })
          )}
        </ul>
      </section>
    </div>
  );
}
