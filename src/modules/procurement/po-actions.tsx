"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import {
  sendPOAction,
  submitPOAction,
} from "@/modules/procurement/actions";

export function POActions({
  poId,
  status,
  role,
}: {
  poId: string;
  status: string;
  role: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (role === "Viewer") return null;

  return (
    <div className="flex flex-wrap gap-2">
      {status === "draft" ? (
        <Button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              await submitPOAction(poId);
              router.refresh();
            })
          }
        >
          Submit for approval
        </Button>
      ) : null}
      {status === "approved" ? (
        <Button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              await sendPOAction(poId);
              router.refresh();
            })
          }
        >
          Send to supplier
        </Button>
      ) : null}
    </div>
  );
}
