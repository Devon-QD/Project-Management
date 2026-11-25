"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createPRAction, submitPRAction } from "@/modules/procurement/actions";

export function CreatePRForm() {
  const router = useRouter();
  const [pending, start] = useTransition();

  return (
    <form
      className="grid max-w-xl gap-2 rounded-md border p-4"
      action={(fd) =>
        start(async () => {
          const res = await createPRAction(fd);
          if (res.ok) {
            await submitPRAction(res.pr.id);
            router.refresh();
          }
        })
      }
    >
      <h2 className="font-semibold">New purchase request</h2>
      <Input name="title" placeholder="Title" required />
      <Input name="description" placeholder="Line description" required />
      <div className="flex gap-2">
        <Input name="qty" type="number" defaultValue={1} className="w-24" />
        <Input name="est_price" type="number" defaultValue={1000} placeholder="Est. unit TT$" />
      </div>
      <Button type="submit" disabled={pending}>
        Submit PR
      </Button>
    </form>
  );
}
