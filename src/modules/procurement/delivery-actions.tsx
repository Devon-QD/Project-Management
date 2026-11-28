"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import {
  markLateAction,
  receiveDeliveryAction,
} from "@/modules/procurement/actions";

type Row = {
  id: string;
  po_id: string;
  status: string;
  expected_date: string;
  task_ids: string[];
  po: { number: string; status: string } | null;
};

export function DeliveryActions({
  deliveries,
  canEdit,
}: {
  deliveries: Row[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  return (
    <div className="space-y-4">
      {canEdit ? (
        <p className="text-muted-foreground text-xs">
          Tip: approve a PO then “Send to supplier” to schedule a delivery. Mark
          late flags linked tasks at-risk without moving dates.
        </p>
      ) : null}
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b">
            <th className="py-2">PO</th>
            <th className="py-2">Expected</th>
            <th className="py-2">Status</th>
            <th className="py-2">Tasks</th>
            <th className="py-2" />
          </tr>
        </thead>
        <tbody>
          {deliveries.length === 0 ? (
            <tr>
              <td colSpan={5} className="text-muted-foreground py-4">
                No deliveries scheduled. Send an approved PO first.
                {canEdit ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="ml-2"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        // no-op refresh helper
                        router.refresh();
                      })
                    }
                  >
                    Refresh
                  </Button>
                ) : null}
              </td>
            </tr>
          ) : (
            deliveries.map((d) => (
              <tr key={d.id} className="border-b">
                <td className="py-2 font-mono text-xs">{d.po?.number ?? d.po_id.slice(0, 8)}</td>
                <td className="py-2">{d.expected_date}</td>
                <td className="py-2">
                  {d.status === "late" ? "🟠 late" : d.status}
                </td>
                <td className="py-2 font-mono text-xs">
                  {d.task_ids.length}
                </td>
                <td className="py-2">
                  {canEdit && d.status === "scheduled" ? (
                    <div className="flex gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={pending}
                        data-testid="mark-late"
                        onClick={() =>
                          start(async () => {
                            await markLateAction(d.id);
                            router.refresh();
                          })
                        }
                      >
                        Mark late
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={pending}
                        onClick={() =>
                          start(async () => {
                            await receiveDeliveryAction(d.id);
                            router.refresh();
                          })
                        }
                      >
                        Receive
                      </Button>
                    </div>
                  ) : null}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
