"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { todayIsoAst } from "@/modules/contracts/calendar";
import {
  ClaimCard,
  NoticeCard,
} from "@/modules/contracts/contract-register-cards";
import { recordClaimAction } from "@/modules/contracts/actions";
import type {
  ContractClaim,
  ContractDeadline,
  ContractNotice,
  ProjectContract,
} from "@/modules/contracts/store";

export function ClaimsRegisterClient({
  projectId,
  contract,
  claims,
  notices,
  deadlines,
}: {
  projectId: string;
  contract: ProjectContract | null;
  claims: ContractClaim[];
  notices: ContractNotice[];
  deadlines: ContractDeadline[];
}) {
  const [pending, start] = useTransition();
  const today = todayIsoAst();

  if (!contract) {
    return (
      <p className="text-muted-foreground text-sm">
        Set up the contract profile first (Contract tab).
      </p>
    );
  }

  return (
    <div className="space-y-8">
      <form
        className="grid gap-3 rounded-none border p-4 sm:grid-cols-2"
        action={(fd) => {
          start(async () => {
            const res = await recordClaimAction(projectId, fd);
            if (!res.ok) toast.error("Could not record claim event");
            else toast.success("Claim event recorded — deadlines & tasks created");
          });
        }}
      >
        <h3 className="sm:col-span-2 text-sm font-semibold">Record claim event</h3>
        <Field label="Event summary">
          <Input name="event_summary" required placeholder="Delay due to …" />
        </Field>
        <Field label="Date aware">
          <Input type="date" name="aware_date" defaultValue={today} required />
        </Field>
        <Field label="Claimant">
          <select
            className="border-input w-full rounded-none border px-2 py-1.5 text-sm"
            name="claimant"
            defaultValue={contract.our_side === "employer" ? "employer" : "contractor"}
          >
            <option value="contractor">Contractor</option>
            <option value="employer">Employer</option>
          </select>
        </Field>
        <Field label="Kind">
          <select
            className="border-input w-full rounded-none border px-2 py-1.5 text-sm"
            name="kind"
            defaultValue="both"
          >
            <option value="time">Time</option>
            <option value="money">Money</option>
            <option value="both">Both</option>
          </select>
        </Field>
        <div className="sm:col-span-2">
          <Button type="submit" disabled={pending}>
            Record &amp; start clocks
          </Button>
        </div>
      </form>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Claims register</h3>
        {claims.length === 0 ? (
          <p className="text-muted-foreground text-sm">No claims yet.</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {claims.map((c) => {
              const dl = deadlines
                .filter((d) => d.source_id === c.id && d.status === "open")
                .sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
              return (
                <ClaimCard
                  key={c.id}
                  projectId={projectId}
                  claim={c}
                  deadline={dl}
                  today={today}
                />
              );
            })}
          </div>
        )}
      </section>

      {notices.length > 0 ? (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold">Notices</h3>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {notices.map((n) => (
              <NoticeCard key={n.id} projectId={projectId} notice={n} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      {children}
    </div>
  );
}