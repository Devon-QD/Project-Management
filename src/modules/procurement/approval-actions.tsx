"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate, formatMoney } from "@/lib/format";
import { decideApprovalAction } from "@/modules/procurement/actions";
import type { Approval } from "@/modules/procurement/store";

export type ApprovalRow = Approval & {
  po_number: string;
  project_name: string;
  supplier_name: string;
  /** Within this person's limit, on a project they approve for. */
  can_decide: boolean;
};

export function ApprovalActions({ approvals }: { approvals: ApprovalRow[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const isOpen = (a: ApprovalRow) => a.status === "pending" || a.status === "escalated";
  const waiting = approvals.filter(isOpen);
  const decided = approvals
    .filter((a) => !isOpen(a))
    .sort((a, b) => (b.decided_at ?? "").localeCompare(a.decided_at ?? ""))
    .slice(0, 20);

  const decide = (a: ApprovalRow, decision: "approved" | "rejected") =>
    start(async () => {
      const res = await decideApprovalAction(a.id, decision, decision === "rejected" ? reason : undefined);
      setError(res.ok ? null : `${a.po_number}: ${res.error}`);
      if (res.ok) {
        setRejecting(null);
        setReason("");
      }
      router.refresh();
    });

  return (
    <div className="space-y-6">
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Waiting for a decision · {waiting.length}</h2>
        {waiting.length ? (
          <ul className="grid gap-3 md:grid-cols-2" data-testid="approvals-waiting">
            {waiting.map((a) => {
              const late = new Date(a.due_at).getTime() < Date.now();
              return (
                <li key={a.id} className="bg-card space-y-3 rounded-lg border p-4 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link href={`/procurement/orders/${a.entity_id}`} className="font-medium hover:underline">
                        {a.po_number} · {a.supplier_name}
                      </Link>
                      <p className="text-muted-foreground text-xs">{a.project_name}</p>
                    </div>
                    <p className="shrink-0 font-semibold tabular-nums">{formatMoney(a.amount_base)}</p>
                  </div>
                  <p className={late ? "text-destructive text-xs font-medium" : "text-muted-foreground text-xs"}>
                    {late ? "Was due" : "Due"} {formatDate(a.due_at, { withTime: true })} · for {a.assignee_role}
                  </p>
                  {a.can_decide && rejecting === a.id ? (
                    <div className="space-y-2">
                      <label className="block space-y-1 text-xs">
                        Why is it rejected?
                        <Input
                          value={reason}
                          maxLength={500}
                          autoFocus
                          onChange={(e) => setReason(e.target.value)}
                          disabled={pending}
                        />
                      </label>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          disabled={pending || !reason.trim()}
                          onClick={() => decide(a, "rejected")}
                        >
                          Reject {a.po_number}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={pending}
                          onClick={() => setRejecting(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : a.can_decide ? (
                    <div className="flex gap-2">
                      <Button type="button" size="sm" disabled={pending} onClick={() => decide(a, "approved")}>
                        Approve
                      </Button>
                      <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => {
                        setReason("");
                        setRejecting(a.id);
                      }}>
                        Reject
                      </Button>
                    </div>
                  ) : (
                    <p className="text-muted-foreground text-xs">Above your approval limit.</p>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">Nothing is waiting.</p>
        )}
      </section>
      {decided.length ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Decided lately</h2>
          <ul className="divide-y rounded-lg border text-sm">
            {decided.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <Link href={`/procurement/orders/${a.entity_id}`} className="min-w-0 hover:underline">
                  {a.po_number} · {a.supplier_name}
                </Link>
                <span className="flex items-center gap-3">
                  <span className="tabular-nums">{formatMoney(a.amount_base)}</span>
                  <StatusChip status={a.status} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
