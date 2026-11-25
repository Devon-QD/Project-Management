"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import {
  decideApprovalAction,
  escalateApprovalsAction,
} from "@/modules/procurement/actions";
import type { Approval } from "@/modules/procurement/store";

export function ApprovalActions({
  approvals: initial,
  role,
}: {
  approvals: Approval[];
  role: string;
}) {
  const [approvals, setApprovals] = useState(initial);
  const router = useRouter();
  const [pending, start] = useTransition();

  return (
    <div className="space-y-4">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={() =>
          start(async () => {
            await escalateApprovalsAction();
            router.refresh();
          })
        }
      >
        Run 48h escalation job
      </Button>
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b">
            <th className="py-2">PO</th>
            <th className="py-2">Amount</th>
            <th className="py-2">Assignee</th>
            <th className="py-2">Status</th>
            <th className="py-2">Due</th>
            <th className="py-2" />
          </tr>
        </thead>
        <tbody>
          {approvals.map((a) => (
            <tr key={a.id} className="border-b">
              <td className="py-2 font-mono text-xs">{a.entity_id.slice(0, 8)}</td>
              <td className="py-2">{formatMoney(a.amount_base)}</td>
              <td className="py-2">{a.assignee_role}</td>
              <td className="py-2">{a.status}</td>
              <td className="py-2 text-xs">
                {new Date(a.due_at).toLocaleString("en-TT", {
                  timeZone: "America/Port_of_Spain",
                })}
              </td>
              <td className="py-2">
                {a.status === "pending" || a.status === "escalated" ? (
                  <div className="flex gap-1">
                    <Button
                      type="button"
                      size="sm"
                      disabled={pending || (role !== a.assignee_role && role !== "Admin")}
                      onClick={() =>
                        start(async () => {
                          const res = await decideApprovalAction(a.id, "approved");
                          if (res.ok) {
                            setApprovals((list) =>
                              list.map((x) =>
                                x.id === a.id ? { ...x, status: "approved" } : x
                              )
                            );
                            router.refresh();
                          }
                        })
                      }
                    >
                      Approve
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          await decideApprovalAction(a.id, "rejected");
                          router.refresh();
                        })
                      }
                    >
                      Reject
                    </Button>
                  </div>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
