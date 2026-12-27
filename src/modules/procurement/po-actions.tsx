"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { sendPOAction, submitPOAction } from "@/modules/procurement/actions";

/** Submit a draft, or send an approved order to its supplier. */
export function POActions({
  poId,
  status,
  canEdit,
  expectedDelivery,
  supplierEmail,
  emailReady,
}: {
  poId: string;
  status: string;
  canEdit: boolean;
  expectedDelivery: string | null;
  supplierEmail: string | null;
  /** The company has set up an email service. */
  emailReady: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [date, setDate] = useState(expectedDelivery ?? "");
  const canEmail = Boolean(supplierEmail) && emailReady;
  const [email, setEmail] = useState(canEmail);

  const run = (work: () => Promise<{ ok: true; note: string } | { ok: false; error: string }>) =>
    start(async () => {
      const res = await work();
      setMessage(res.ok ? res.note : res.error);
      router.refresh();
    });

  return (
    <div className="space-y-3">
      {canEdit && (status === "draft" || status === "rejected") ? (
        <Button
          type="button"
          disabled={pending}
          onClick={() =>
            run(async () => {
              const res = await submitPOAction(poId);
              if (!res.ok) return res;
              return {
                ok: true,
                note: res.told
                  ? `Sent for approval. ${res.told} ${res.told === 1 ? "person was" : "people were"} told.`
                  : "Sent for approval, but nobody else on this project can approve this amount.",
              };
            })
          }
        >
          Submit for approval
        </Button>
      ) : null}
      {canEdit && status === "approved" ? (
        <div className="max-w-md space-y-3 rounded-lg border p-4 text-sm">
          <h2 className="font-semibold">Send to the supplier</h2>
          <label className="block space-y-1">
            Expected delivery
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} disabled={pending} />
          </label>
          {canEmail ? (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={email}
                onChange={(e) => setEmail(e.target.checked)}
                disabled={pending}
              />
              Email the order to {supplierEmail}
            </label>
          ) : (
            <p className="text-muted-foreground">
              {supplierEmail
                ? "Email is not set up yet, so send the order to the supplier yourself."
                : "This supplier has no email address in the directory, so send the order yourself."}
            </p>
          )}
          <Button
            type="button"
            disabled={pending || !date}
            onClick={() =>
              run(async () => {
                const res = await sendPOAction(poId, { expected_delivery: date, email });
                if (!res.ok) return res;
                return {
                  ok: true,
                  note: res.emailed
                    ? `The order is on its way to ${res.emailed}. Its delivery is scheduled.`
                    : "Marked as sent. Its delivery is scheduled.",
                };
              })
            }
          >
            {canEmail && email ? "Send order" : "Mark as sent"}
          </Button>
        </div>
      ) : null}
      {message ? (
        <p role="status" className="text-sm">
          {message}
        </p>
      ) : null}
    </div>
  );
}
