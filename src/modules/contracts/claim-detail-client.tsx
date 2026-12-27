"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate, formatMoney } from "@/lib/format";
import { Label } from "@/components/ui/label";
import {
  DeadlineChip,
  humanizeRuleKey,
} from "@/modules/contracts/contract-register-cards";
import { calendarDaysBetween, todayIsoAst } from "@/modules/contracts/calendar";
import {
  recordNoticeIssuedAction,
  saveClaimValueAction,
  settleClaimAction,
} from "@/modules/contracts/actions";
import type { ContractClaim, ContractDeadline } from "@/modules/contracts/store";
import { statusLabel } from "@/lib/status-label";

export function ClaimDetailClient({
  projectId,
  claim,
  deadlines,
  canEdit,
  canSettle,
}: {
  canEdit: boolean;
  canSettle: boolean;
  projectId: string;
  claim: ContractClaim;
  deadlines: ContractDeadline[];
}) {
  const [pending, start] = useTransition();
  const today = todayIsoAst();
  const closed = ["agreed", "rejected", "withdrawn", "time_barred", "lapsed"].includes(claim.status);
  const open = deadlines.filter((d) => d.status === "open" || d.status === "missed");

  return (
    <div className="space-y-6">
      <p className="text-muted-foreground">
        <Link className="text-primary text-sm underline" href={`/projects/${projectId}/claims`}>
          ← Claims &amp; notices register
        </Link>
      </p>
      <section
        className="rounded-lg border p-4"
        data-slot="fidic-claim-detail"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-mono text-sm font-semibold">{claim.number}</h3>
          <span className="text-muted-foreground text-xs capitalize">
            {statusLabel(claim.status)} · {claim.claimant} ·{" "}
            {claim.kind === "both" ? "time and money" : claim.kind}
          </span>
        </div>
        <p className="mt-3 text-sm leading-relaxed">{claim.event_summary}</p>
        <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
          <SessionRow label="Date aware" value={formatDate(claim.aware_date)} />
          <SessionRow
            label="Detail submitted"
            value={claim.detailed_submitted_at ? formatDate(claim.detailed_submitted_at) : "—"}
          />
          <SessionRow
            label="Amount claimed"
            value={claim.claimed_amount_base != null ? formatMoney(claim.claimed_amount_base) : "—"}
          />
          <SessionRow
            label="Claimed extension"
            value={claim.claimed_days != null ? `${claim.claimed_days} days` : "—"}
          />
          {claim.status === "agreed" ? (
            <>
              <SessionRow
                label="Amount agreed"
                value={claim.agreed_amount_base != null ? formatMoney(claim.agreed_amount_base) : "—"}
              />
              <SessionRow
                label="Extension agreed"
                value={claim.agreed_days != null ? `${claim.agreed_days} days` : "—"}
              />
            </>
          ) : null}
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
                  className="flex justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                >
                  <span className="truncate">{humanizeRuleKey(d.rule_key)}</span>
                  <span className="shrink-0 tabular-nums">{formatDate(d.due_date)}</span>
                  <DeadlineChip days={left} ours={d.is_ours} consequence={d.consequence} />
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {!closed && canEdit ? <ClaimValueForm projectId={projectId} claim={claim} /> : null}
      {!closed && canSettle ? <SettleClaimForm projectId={projectId} claim={claim} /> : null}

      {!claim.notice_id && !closed ? (
        <form
          className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2"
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
      ) : claim.notice_id ? (
        <p className="text-muted-foreground text-sm">Notice already issued for this claim.</p>
      ) : null}
    </div>
  );
}

function ClaimValueForm({ projectId, claim }: { projectId: string; claim: ContractClaim }) {
  const [pending, start] = useTransition();
  return (
    <form
      className="grid gap-3 rounded-lg border p-4 sm:grid-cols-3"
      action={(fd) =>
        start(async () => {
          const res = await saveClaimValueAction(projectId, claim.id, fd);
          if (res.ok) toast.success("Claim value saved");
          else toast.error(res.error);
        })
      }
    >
      <h4 className="text-sm font-semibold sm:col-span-3">What is being claimed</h4>
      <Field label="Amount (TT$)">
        <Input
          type="number"
          name="amount"
          min="0"
          step="0.01"
          defaultValue={claim.claimed_amount_base ?? ""}
          disabled={claim.kind === "time"}
        />
      </Field>
      <Field label="Extension of time (days)">
        <Input
          type="number"
          name="days"
          min="0"
          step="1"
          defaultValue={claim.claimed_days ?? ""}
          disabled={claim.kind === "money"}
        />
      </Field>
      <Field label="Detailed claim submitted on">
        <Input
          type="date"
          name="detailed_submitted_at"
          defaultValue={claim.detailed_submitted_at?.slice(0, 10) ?? ""}
        />
      </Field>
      <div className="sm:col-span-3">
        <Button type="submit" size="sm" disabled={pending}>
          Save claim value
        </Button>
      </div>
    </form>
  );
}

function SettleClaimForm({ projectId, claim }: { projectId: string; claim: ContractClaim }) {
  const [pending, start] = useTransition();
  const [outcome, setOutcome] = useState("agreed");
  return (
    <form
      className="grid gap-3 rounded-lg border p-4 sm:grid-cols-3"
      action={(fd) =>
        start(async () => {
          const res = await settleClaimAction(projectId, claim.id, fd);
          if (res.ok) toast.success("Claim closed");
          else toast.error(res.error);
        })
      }
    >
      <h4 className="text-sm font-semibold sm:col-span-3">Close this claim</h4>
      <Field label="How it ended">
        <select
          name="outcome"
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
          className="border-input h-9 w-full rounded-md border px-2 text-sm"
        >
          <option value="agreed">Agreed</option>
          <option value="rejected">Rejected</option>
          <option value="withdrawn">Withdrawn</option>
        </select>
      </Field>
      {outcome === "agreed" ? (
        <>
          <Field label="Amount agreed (TT$)">
            <Input type="number" name="amount" min="0" step="0.01" disabled={claim.kind === "time"} />
          </Field>
          <Field label="Extension agreed (days)">
            <Input type="number" name="days" min="0" step="1" disabled={claim.kind === "money"} />
          </Field>
          <p className="text-muted-foreground text-xs sm:col-span-3">
            This records the agreement. To move the completion date, also grant the extension of time on
            the Contract page.
          </p>
        </>
      ) : null}
      <div className="sm:col-span-3">
        <Button type="submit" size="sm" variant="outline" disabled={pending}>
          Close claim
        </Button>
      </div>
    </form>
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
