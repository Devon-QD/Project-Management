"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addCostEntryAction } from "@/modules/budget/cost-actions";

export function AddCostEntryForm({
  projectId,
  codes,
}: {
  projectId: string;
  codes: { id: string; code: string; name: string }[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  return (
    <form
      key={formKey}
      className="flex max-w-3xl flex-wrap gap-2 rounded-none border p-3"
      action={(fd) =>
        start(async () => {
          const res = await addCostEntryAction(fd);
          if (res.ok) {
            setError(null);
            setFormKey((k) => k + 1);
            router.refresh();
          } else setError(res.error);
        })
      }
    >
      <input type="hidden" name="project_id" value={projectId} />
      <Input name="description" placeholder="Cost entry" required className="min-w-40 flex-1" />
      <select
        name="cost_code_id"
        required
        defaultValue=""
        aria-label="Cost code"
        className="border-input bg-background h-9 rounded-none border px-3 text-sm"
      >
        <option value="" disabled>
          Cost code
        </option>
        {codes.map((c) => (
          <option key={c.id} value={c.id}>
            {c.code} · {c.name}
          </option>
        ))}
      </select>
      <Input
        name="entry_date"
        type="date"
        aria-label="Entry date"
        defaultValue={new Date().toISOString().slice(0, 10)}
        className="w-40"
      />
      <Input name="amount" type="number" min="0" step="any" placeholder="TT$" required className="w-28" />
      <Button type="submit" disabled={pending}>
        Post cost
      </Button>
      {error ? <p className="text-destructive w-full text-xs">{error}</p> : null}
    </form>
  );
}
