"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  densePadClass,
  floatHoverClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { formatIsoDate, formatMoney, formatMonth } from "@/lib/format";
import { todayIsoAst } from "@/modules/contracts/calendar";
import {
  certifyIpcAction,
  grantEotAction,
  recordPaymentReceivedAction,
  recordSecurityAction,
  recordVariationAction,
  submitStatementAction,
} from "@/modules/contracts/actions";
import { certificateNetDue } from "@/modules/contracts/store";
import type {
  ContractDeadline,
  ContractPaymentCertificate,
  ContractSecurity,
  ProjectContract,
} from "@/modules/contracts/store";
import type { ChangeOrder } from "@/modules/field-control/store";
import type { PaymentApplication } from "@/modules/scale/store";
import { SECURITY_KINDS, VARIATION_KINDS } from "@/modules/contracts/vocabulary";
import type { ContractExposure } from "@/modules/contracts/exposure";
import { StatusChip } from "@/components/status-chip";
import { statusLabel } from "@/lib/status-label";

export function PaymentsClient({
  projectId,
  contract,
  statements,
  certificates,
  variations,
  securities,
  deadlines,
  exposure,
  includeVariations,
}: {
  projectId: string;
  contract: ProjectContract;
  statements: PaymentApplication[];
  certificates: ContractPaymentCertificate[];
  variations: ChangeOrder[];
  securities: ContractSecurity[];
  deadlines: ContractDeadline[];
  exposure: ContractExposure;
  includeVariations: boolean;
}) {
  const [pending, start] = useTransition();
  const today = todayIsoAst();
  const currency = contract.currency ?? "TTD";
  const side = contract.our_side;

  return (
    <div className="space-y-8" data-slot="fidic-phase2-money">
      <ExposureStrip exposure={exposure} currency={currency} />

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">
          {side === "engineer" ? "Statements to certify" : "Statements"}
        </h3>
        <p className="text-muted-foreground text-xs">
          Cl. 14.6 certificate clock and Cl. 14.7 payment clock start when a Statement is recorded.
        </p>
        {(side === "contractor" || side === "employer") && (
          <form
            className="grid gap-3 rounded-lg border p-4 sm:grid-cols-3"
            action={(fd) => {
              start(async () => {
                const res = await submitStatementAction(projectId, fd);
                if (!res.ok) toast.error("Could not submit Statement");
                else toast.success("Statement recorded — certify and pay clocks started");
              });
            }}
          >
            <Field label="Period label">
              <Input name="period" placeholder="2026-11" required />
            </Field>
            <Field label="Period end">
              <Input type="date" name="period_end" defaultValue={today} required />
            </Field>
            <Field label="Submitted">
              <Input type="date" name="submitted_at" defaultValue={today} required />
            </Field>
            <Field label="Amount (base)">
              <Input type="number" name="amount_base" min={0} step="0.01" required />
            </Field>
            <Field label="Retention %">
              <Input type="number" name="retention_pct" defaultValue={10} min={0} max={100} />
            </Field>
            <Field label="Kind">
              <select
                className="border-input w-full rounded-md border px-2 py-1.5 text-sm"
                name="statement_kind"
                defaultValue="interim"
              >
                <option value="interim">Interim</option>
                <option value="advance">Advance</option>
                <option value="completion">Completion</option>
                <option value="final">Final</option>
              </select>
            </Field>
            <div className="sm:col-span-3">
              <Button type="submit" disabled={pending}>
                {side === "contractor" ? "Submit Statement" : "Record Statement received"}
              </Button>
            </div>
          </form>
        )}
        {statements.length === 0 ? (
          <p className="text-muted-foreground text-sm">No Statements yet.</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {statements.map((s) => (
              <article
                key={s.id}
                className={cn(floatSurfaceClass, densePadClass, floatHoverClass, "p-2.5")}
              >
                <div className="flex justify-between font-mono text-xs font-semibold">
                  <span>{s.number}</span>
                  <StatusChip status={s.status} />
                </div>
                <p className="mt-1 text-xs font-medium">
                  {formatMoney(s.amount_base, currency)} · ret {formatMoney(s.retention_base, currency)}
                </p>
                <p className="text-muted-foreground mt-1 text-xs tabular-nums">
                  {formatMonth(s.period, true)} · {s.submitted_at ? formatIsoDate(s.submitted_at) : "draft"}
                </p>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Payment certificates</h3>
        {certificates.length === 0 ? (
          <p className="text-muted-foreground text-sm">No certificates yet.</p>
        ) : (
          <ul className="space-y-3">
            {certificates.map((c) => {
              const ipcDue = deadlines.find(
                (d) =>
                  d.source_id === c.statement_id &&
                  d.rule_key === "payment.ipc.engineer" &&
                  d.status === "open"
              );
              const payDue = deadlines.find(
                (d) =>
                  d.source_id === c.statement_id &&
                  d.rule_key === "payment.pay.employer" &&
                  d.status === "open"
              );
              return (
                <li key={c.id} className={cn(floatSurfaceClass, densePadClass, "p-3")}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-mono text-xs font-semibold">
                      {c.number} · {c.kind}
                    </span>
                    <span className="text-muted-foreground text-xs capitalize">{statusLabel(c.status)}</span>
                  </div>
                  <p className="mt-1 text-sm">
                    Certified {formatMoney(c.amount_certified_base, c.currency)} · net{" "}
                    {formatMoney(certificateNetDue(c), c.currency)}
                  </p>
                  <p className="text-muted-foreground mt-1 text-xs">
                    Retention {formatMoney(c.retention_base, c.currency)} · advance recovery{" "}
                    {formatMoney(c.advance_recovery_base, c.currency)} · delay damages{" "}
                    {formatMoney(c.delay_damages_base, c.currency)}
                  </p>
                  {ipcDue ? (
                    <p className="mt-1 text-xs">
                      Certify due {formatIsoDate(ipcDue.due_date)}
                      {ipcDue.is_ours ? " · Ours" : " · Theirs"}
                    </p>
                  ) : null}
                  {payDue ? (
                    <p className="mt-1 text-xs">
                      Pay due {formatIsoDate(payDue.due_date)}
                      {payDue.is_ours ? " · Ours" : " · Theirs (waiting on)"}
                    </p>
                  ) : null}
                  {c.status === "draft" && side === "engineer" ? (
                    <form
                      className="mt-3 grid gap-2 sm:grid-cols-4"
                      action={(fd) => {
                        fd.set("certificate_id", c.id);
                        start(async () => {
                          const res = await certifyIpcAction(projectId, fd);
                          if (!res.ok) toast.error("Could not certify");
                          else toast.success("Certificate issued");
                        });
                      }}
                    >
                      <input type="hidden" name="certificate_id" value={c.id} />
                      <Field label="Certified amount">
                        <Input
                          type="number"
                          name="amount_certified_base"
                          defaultValue={c.amount_certified_base}
                          required
                        />
                      </Field>
                      <Field label="Retention">
                        <Input
                          type="number"
                          name="retention_base"
                          defaultValue={c.retention_base}
                          required
                        />
                      </Field>
                      <Field label="Advance recovery">
                        <Input
                          type="number"
                          name="advance_recovery_base"
                          defaultValue={c.advance_recovery_base}
                        />
                      </Field>
                      <Field label="Delay damages">
                        <Input
                          type="number"
                          name="delay_damages_base"
                          defaultValue={c.delay_damages_base}
                        />
                      </Field>
                      <Field label="Certified date">
                        <Input type="date" name="certified_at" defaultValue={today} required />
                      </Field>
                      <div className="flex items-end">
                        <Button type="submit" size="sm" disabled={pending}>
                          Issue IPC
                        </Button>
                      </div>
                    </form>
                  ) : null}
                  {c.status === "certified" && (side === "employer" || side === "contractor") ? (
                    <form
                      className="mt-3 flex flex-wrap items-end gap-2"
                      action={(fd) => {
                        fd.set("certificate_id", c.id);
                        start(async () => {
                          const res = await recordPaymentReceivedAction(projectId, fd);
                          if (!res.ok) toast.error("Could not record payment");
                          else toast.success("Payment recorded");
                        });
                      }}
                    >
                      <input type="hidden" name="certificate_id" value={c.id} />
                      <Field label="Paid date">
                        <Input type="date" name="paid_at" defaultValue={today} required />
                      </Field>
                      <Field label="Amount paid">
                        <Input
                          type="number"
                          name="paid_amount_base"
                          defaultValue={certificateNetDue(c)}
                          required
                        />
                      </Field>
                      <Button type="submit" size="sm" disabled={pending}>
                        {side === "employer" ? "Record paid" : "Payment received"}
                      </Button>
                    </form>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {includeVariations ? (
        <VariationsPanel
          projectId={projectId}
          side={side}
          variations={variations}
          pending={pending}
          start={start}
          today={today}
          currency={currency}
        />
      ) : null}

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Securities &amp; guarantees</h3>
        <p className="text-muted-foreground text-xs">Cl. 4.2 / 14.2 expiry alerts. Clause refs only.</p>
        <form
          className="grid gap-3 rounded-lg border p-4 sm:grid-cols-3"
          action={(fd) => {
            start(async () => {
              const res = await recordSecurityAction(projectId, fd);
              if (!res.ok) toast.error("Could not record security");
              else toast.success("Security recorded — expiry clock started");
            });
          }}
        >
          <Field label="Kind">
            <select
              className="border-input w-full rounded-md border px-2 py-1.5 text-sm"
              name="kind"
              defaultValue="performance"
            >
              {SECURITY_KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Issuer">
            <Input name="issuer_name" required placeholder="Bank / insurer" />
          </Field>
          <Field label="Amount">
            <Input type="number" name="amount" min={1} required />
          </Field>
          <Field label="Issued">
            <Input type="date" name="issued_at" defaultValue={today} required />
          </Field>
          <Field label="Expires">
            <Input type="date" name="expires_at" required />
          </Field>
          <div className="flex items-end">
            <Button type="submit" disabled={pending}>
              Record security
            </Button>
          </div>
        </form>
        {securities.length === 0 ? (
          <p className="text-muted-foreground text-sm">No securities recorded.</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {securities.map((s) => (
              <article key={s.id} className={cn(floatSurfaceClass, densePadClass, "p-2.5")}>
                <p className="text-xs font-semibold capitalize">{s.kind.replace(/_/g, " ")}</p>
                <p className="mt-1 text-xs">
                  {s.issuer_name} · {formatMoney(s.amount, s.currency)}
                </p>
                <p className="text-muted-foreground mt-1 text-xs tabular-nums">
                  Expires {formatIsoDate(s.expires_at)}
                </p>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Extension of Time</h3>
        <form
          className="flex flex-wrap items-end gap-3 rounded-lg border p-4"
          action={(fd) => {
            start(async () => {
              const res = await grantEotAction(projectId, fd);
              if (!res.ok) toast.error("Could not grant EOT");
              else toast.success("EOT approved — schedule baseline saved");
            });
          }}
        >
          <Field label="Days granted">
            <Input type="number" name="days_granted" min={1} required className="w-28" />
          </Field>
          <Field label="Approved">
            <Input type="date" name="approved_at" defaultValue={today} required />
          </Field>
          <Field label="Notes">
            <Input name="notes" placeholder="Linked claim / variation" className="w-56" />
          </Field>
          <Button type="submit" disabled={pending}>
            Grant EOT + baseline
          </Button>
        </form>
      </section>
    </div>
  );
}

function VariationsPanel({
  projectId,
  side,
  variations,
  pending,
  start,
  today,
  currency,
}: {
  projectId: string;
  side: string;
  variations: ChangeOrder[];
  pending: boolean;
  start: (fn: () => Promise<void>) => void;
  today: string;
  currency: string;
}) {
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold">Variations</h3>
      <p className="text-muted-foreground text-xs">
        Cl. 13 register on the existing change-order records. Approval still revises budget.
      </p>
      <form
        className="grid gap-3 rounded-lg border p-4 sm:grid-cols-3"
        action={(fd) => {
          start(async () => {
            const res = await recordVariationAction(projectId, fd);
            if (!res.ok) toast.error("Could not record variation");
            else toast.success("Variation recorded — side-aware tasks created");
          });
        }}
      >
        <Field label="Title">
          <Input name="title" required placeholder="Instruction / proposal" />
        </Field>
        <Field label="Amount">
          <Input type="number" name="amount_base" required />
        </Field>
        <Field label="Schedule days">
          <Input type="number" name="schedule_impact_days" defaultValue={0} />
        </Field>
        <Field label="Type">
          <select
            className="border-input w-full rounded-md border px-2 py-1.5 text-sm"
            name="variation_kind"
            defaultValue={side === "contractor" ? "contractor_proposal" : "instruction"}
          >
            {VARIATION_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Instructed">
          <Input type="date" name="instructed_at" defaultValue={today} required />
        </Field>
        <div className="flex items-end">
          <Button type="submit" disabled={pending}>
            {side === "engineer" ? "Instruct variation" : "Record variation"}
          </Button>
        </div>
      </form>
      {variations.length === 0 ? (
        <p className="text-muted-foreground text-sm">No variations yet.</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {variations.map((v) => (
            <li key={v.id} className="border-b py-2">
              {v.number} · {v.title} · {formatMoney(v.amount_base, currency)} · +
              {v.schedule_impact_days}d · {statusLabel(v.status)}
              {v.variation_kind ? ` · ${v.variation_kind.replace(/_/g, " ")}` : ""}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ExposureStrip({
  exposure,
  currency,
}: {
  exposure: ContractExposure;
  currency: string;
}) {
  const cells = [
    ["Accepted", formatMoney(exposure.acceptedAmount, currency)],
    ["Variations approved", formatMoney(exposure.variationsApproved, currency)],
    ["Claims likely", formatMoney(exposure.claimsLikely, currency)],
    ["Certified", formatMoney(exposure.certified, currency)],
    ["Paid", formatMoney(exposure.paid, currency)],
    ["Retention held", formatMoney(exposure.retentionHeld, currency)],
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" data-slot="fidic-exposure">
      {cells.map(([label, value]) => (
        <div key={label} className={cn(floatSurfaceClass, densePadClass, "p-2.5")}>
          <dt className="text-muted-foreground text-xs font-bold tracking-wide uppercase">
            {label}
          </dt>
          <dd className="mt-1 text-sm font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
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
