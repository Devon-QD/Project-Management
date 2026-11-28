"use client";

import Link from "next/link";
import { useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DeadlineChip,
  humanizeRuleKey,
} from "@/modules/contracts/contract-register-cards";
import { calendarDaysBetween, todayIsoAst } from "@/modules/contracts/calendar";
import { recordNoticeIssuedAction } from "@/modules/contracts/actions";
import type { ContractClaim, ContractDeadline } from "@/modules/contracts/store";

export function ClaimDetailClient({
  projectId,
  claim,
  deadlines,
}: {
  projectId: string;
  claim: ContractClaim;
  deadlines: ContractDeadline[];
}) {
  const [pending, start] = useTransition();
  const today = todayIsoAst();
  const open = deadlines.filter((d) => d.status === "open" || d.status === "missed");

  return (
    <div className="space-y-6">
      <p className="text-muted-foreground">
        <Link className="text-primary text-sm underline" href={`/projects/${projectId}/claims`}>
          ← Claims &amp; notices register
        </Link>
      </p>
      <section
        className="rounded-none border p-4"
        data-slot="fidic-claim-detail"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-mono text-sm font-semibold">{claim.number}</h3>
          <span className="text-muted-foreground text-xs capitalize">
            {claim.status.replace(/_/g, " ")} · {claim.claimant} · {claim.kind}
          </span>
        </div>
        <p className="mt-3 text-sm leading-relaxed">{claim.event_summary}</p>
        <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
          <SessionRow label="Date aware" value={claim.aware_date} />
          <SessionRow
            label="Claimed extension"
            value={claim.claimed_days != null ? `${claim.claimed_days} days` : "—"}
          />
        </dl>
      </section>

      <section className="space-y-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide">Open deadlines</h4>
        {open.length === 0 ? (
          <p className="text-muted-foreground text-sm">None open.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {open.map((d) => {
              const left = calendarDaysBetween(today, d.due_date);
              return (
                <li
                  key={d.id}
                  className="flex justify-between gap-2 rounded-none border px-3 py-2 text-xs"
                >
                  <span className="truncate">{humanizeRuleKey(d.rule_key)}</span>
                  <span className="shrink-0 tabular-nums">{d.due_date}</span>
                  <DeadlineChip days={left} ours={d.is_ours} consequence={d.consequence} />
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {!claim.notice_id ? (
        <form
          className="grid gap-3 rounded-none border p-4 sm:grid-cols-2"
          action={(fd) => {
            fd.set("claim_id", claim.id);
            start(async () => {
              const res = await recordNoticeIssuedAction(projectId, fd);
              if (!res.ok) toast.error("Could not record notice");
              else toast.success("Notice recorded");
            });
          }}
        >
          <h4 className="sm:col-span-2 text-sm font-semibold">Issue notice of claim</h4>
          <Field label="Issued date">
            <Input type="date" name="issued_at" defaultValue={today} required />
          </Field>
          <Field label="Subject">
            <Input name="subject" defaultValue="Notice of claim" required />
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit" size="sm" disabled={pending}>
              Record notice
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-muted-foreground text-sm">Notice already issued for this claim.</p>
      )}
    </div>
  );
}

function SessionRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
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
