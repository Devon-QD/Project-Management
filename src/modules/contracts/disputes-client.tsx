"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { formatIsoDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  densePadClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { todayIsoAst } from "@/modules/contracts/calendar";
import {
  recordDisputeDecisionAction,
  referDisputeAction,
} from "@/modules/contracts/actions";
import type { ContractDispute, ProjectContract } from "@/modules/contracts/store";
import { statusLabel } from "@/lib/status-label";

export function DisputesClient({
  projectId,
  contract,
  disputes,
}: {
  projectId: string;
  contract: ProjectContract;
  disputes: ContractDispute[];
}) {
  const [pending, start] = useTransition();
  const today = todayIsoAst();

  return (
    <div className="space-y-6" data-slot="fidic-phase3-disputes">
      <section className={cn(floatSurfaceClass, densePadClass, "space-y-3")}>
        <h3 className="text-sm font-semibold">DAAB / DAB register</h3>
        <p className="text-muted-foreground text-xs">
          Clause numbers and calendar-day clocks only. Referral starts the decision clock.
        </p>
        <form
          className="grid max-w-lg gap-2"
          action={(fd) =>
            start(async () => {
              const res = await referDisputeAction(projectId, fd);
              if (!res.ok) toast.error(res.error);
            })
          }
        >
          <div>
            <Label htmlFor="subject">Subject</Label>
            <Input id="subject" name="subject" required placeholder="Matter referred" />
          </div>
          <div>
            <Label htmlFor="referred_at">Referred</Label>
            <Input id="referred_at" name="referred_at" type="date" defaultValue={today} required />
          </div>
          <Button type="submit" disabled={pending} size="sm">
            Refer dispute
          </Button>
        </form>
        <ul className="space-y-2 text-sm">
          {disputes.length === 0 ? (
            <li className="text-muted-foreground">No referrals yet.</li>
          ) : (
            disputes.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2 border-b py-2">
                <span>
                  {d.number} · {d.kind.toUpperCase()} Cl. {d.clause_ref} · {d.subject} ·{" "}
                  {statusLabel(d.status)} · decision due {formatIsoDate(d.decision_due_at)}
                </span>
                {d.status === "referred" ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const res = await recordDisputeDecisionAction(projectId, d.id);
                        if (!res.ok) toast.error(res.error);
                      })
                    }
                  >
                    Record decision
                  </Button>
                ) : null}
              </li>
            ))
          )}
        </ul>
      </section>
    </div>
  );
}
