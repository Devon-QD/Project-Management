"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/format";
import { markLateAction, receiveDeliveryAction } from "@/modules/procurement/actions";

export type DeliveryRow = {
  id: string;
  po_id: string;
  po_number: string;
  supplier_name: string;
  project_name: string;
  status: string;
  expected_date: string;
  received_date: string | null;
  notes: string;
  task_count: number;
  can_edit: boolean;
};

const isOpen = (d: DeliveryRow) => d.status === "scheduled" || d.status === "late";

export function DeliveryActions({ deliveries, today }: { deliveries: DeliveryRow[]; today: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [receiving, setReceiving] = useState<string | null>(null);
  const open = deliveries
    .filter(isOpen)
    .sort((a, b) => a.expected_date.localeCompare(b.expected_date));
  const arrived = deliveries
    .filter((d) => !isOpen(d))
    .sort((a, b) => (b.received_date ?? "").localeCompare(a.received_date ?? ""))
    .slice(0, 50);

  const run = (work: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      const res = await work();
      setError(res.ok ? null : (res.error ?? "That did not save."));
      if (res.ok) setReceiving(null);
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
        <h2 className="text-sm font-semibold">On the way · {open.length}</h2>
        {open.length ? (
          <ul className="grid gap-3 md:grid-cols-2">
            {open.map((d) => {
              const late = d.status === "late" || d.expected_date < today;
              return (
                <li key={d.id} className="bg-card space-y-3 rounded-lg border p-4 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link href={`/procurement/orders/${d.po_id}`} className="font-medium hover:underline">
                        {d.po_number} · {d.supplier_name}
                      </Link>
                      <p className="text-muted-foreground text-xs">
                        {d.project_name}
                        {d.task_count
                          ? ` · ${d.task_count} linked task${d.task_count === 1 ? "" : "s"}`
                          : ""}
                      </p>
                    </div>
                    <StatusChip status={d.status} />
                  </div>
                  <p className={late ? "text-destructive text-xs font-medium" : "text-muted-foreground text-xs"}>
                    {late ? "Was due" : "Due"} {formatDate(d.expected_date)}
                  </p>
                  {d.can_edit && receiving === d.id ? (
                    <ReceiveForm
                      today={today}
                      pending={pending}
                      onCancel={() => setReceiving(null)}
                      onSave={(input) => run(() => receiveDeliveryAction(d.id, input))}
                    />
                  ) : d.can_edit ? (
                    <div className="flex gap-2">
                      <Button type="button" size="sm" disabled={pending} onClick={() => setReceiving(d.id)}>
                        Record arrival
                      </Button>
                      {d.status === "scheduled" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={pending}
                          data-testid="mark-late"
                          onClick={() => run(() => markLateAction(d.id))}
                        >
                          Mark late
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">
            Nothing is on the way. A delivery shows here when an approved order is sent to its supplier.
          </p>
        )}
      </section>
      {arrived.length ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Arrived</h2>
          <ul className="divide-y rounded-lg border text-sm">
            {arrived.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div className="min-w-0">
                  <Link href={`/procurement/orders/${d.po_id}`} className="hover:underline">
                    {d.po_number} · {d.supplier_name}
                  </Link>
                  {d.notes ? <p className="text-muted-foreground text-xs">{d.notes}</p> : null}
                </div>
                <span className="flex items-center gap-3">
                  <span className="text-muted-foreground text-xs">
                    {formatDate(d.received_date)}
                    {d.received_date && d.received_date > d.expected_date ? " (late)" : ""}
                  </span>
                  <StatusChip status={d.status} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function ReceiveForm({
  today,
  pending,
  onSave,
  onCancel,
}: {
  today: string;
  pending: boolean;
  onSave: (input: { received_date: string; rest_expected: string | null; notes: string }) => void;
  onCancel: () => void;
}) {
  const [date, setDate] = useState(today);
  const [part, setPart] = useState(false);
  const [rest, setRest] = useState("");
  const [notes, setNotes] = useState("");
  return (
    <form
      className="space-y-3 border-t pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ received_date: date, rest_expected: part ? rest : null, notes });
      }}
    >
      <label className="block space-y-1 text-xs">
        Date it arrived
        <Input type="date" required max={today} value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={part} onChange={(e) => setPart(e.target.checked)} />
        Only part of it came
      </label>
      {part ? (
        <label className="block space-y-1 text-xs">
          When is the rest expected?
          <Input type="date" required min={date} value={rest} onChange={(e) => setRest(e.target.value)} />
        </label>
      ) : null}
      <label className="block space-y-1 text-xs">
        Notes (optional)
        <Input
          value={notes}
          maxLength={1000}
          placeholder={part ? "What is still missing" : "Damage, shortages, who signed"}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          Save arrival
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
