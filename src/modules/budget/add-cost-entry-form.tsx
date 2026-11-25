"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addCostEntryAction } from "@/modules/budget/cost-actions";

export function AddCostEntryForm({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <form
      className="flex max-w-xl flex-wrap gap-2 rounded-md border p-3"
      action={(fd) =>
        start(async () => {
          await addCostEntryAction(fd);
          router.refresh();
        })
      }
    >
      <input type="hidden" name="project_id" value={projectId} />
      <Input name="description" placeholder="Cost entry" required className="min-w-40 flex-1" />
      <Input name="amount" type="number" placeholder="TT$" required className="w-28" />
      <Button type="submit" disabled={pending}>
        Post cost
      </Button>
    </form>
  );
}
