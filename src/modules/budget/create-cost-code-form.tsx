"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createCostCodeAction } from "@/modules/budget/actions";

export function CreateCostCodeForm() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <form
      className="flex max-w-xl flex-wrap gap-2"
      action={(fd) =>
        start(async () => {
          await createCostCodeAction(fd);
          router.refresh();
        })
      }
    >
      <Input name="code" placeholder="Code" required className="w-28" />
      <Input name="name" placeholder="Name" required className="min-w-40 flex-1" />
      <Input name="category" placeholder="Category" className="w-32" />
      <Button type="submit" disabled={pending}>
        Add
      </Button>
    </form>
  );
}
