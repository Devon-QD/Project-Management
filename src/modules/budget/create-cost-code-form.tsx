"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createCostCodeAction } from "@/modules/budget/actions";

export function CreateCostCodeForm() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  return (
    <form
      key={formKey}
      className="flex max-w-xl flex-wrap gap-2"
      action={(fd) =>
        start(async () => {
          try {
            const res = await createCostCodeAction(fd);
            if (!res.ok) {
              setError(res.error);
              return;
            }
            setError(null);
            setFormKey((k) => k + 1);
            router.refresh();
          } catch {
            setError("Couldn't add the cost code. Try again.");
          }
        })
      }
    >
      <Input name="code" placeholder="Code" required className="w-28" />
      <Input name="name" placeholder="Name" required className="min-w-40 flex-1" />
      <Input name="category" placeholder="Category" className="w-32" />
      <Button type="submit" disabled={pending}>
        Add
      </Button>
      {error ? (
        <p role="alert" className="text-destructive w-full text-xs">
          {error}
        </p>
      ) : null}
    </form>
  );
}
