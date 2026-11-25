"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createPOAction, submitPOAction } from "@/modules/procurement/actions";

type Props = {
  suppliers: { id: string; name: string }[];
  codes: { id: string; code: string; name: string }[];
  tasks: { id: string; title: string }[];
};

export function CreatePOForm({ suppliers, codes, tasks }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();

  return (
    <form
      className="grid max-w-2xl gap-3 rounded-md border p-4"
      action={(fd) =>
        start(async () => {
          const res = await createPOAction(fd);
          if (res.ok) {
            await submitPOAction(res.po.id);
            router.push(`/procurement/orders/${res.po.id}`);
          }
        })
      }
    >
      <h2 className="font-semibold">New purchase order</h2>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="grid gap-1">
          <Label>Supplier</Label>
          <select
            name="supplier_id"
            required
            className="border-input bg-background h-9 rounded-md border px-3 text-sm"
          >
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1">
          <Label>Currency</Label>
          <select
            name="currency"
            defaultValue="USD"
            className="border-input bg-background h-9 rounded-md border px-3 text-sm"
          >
            <option value="USD">USD (FX 6.8)</option>
            <option value="TTD">TTD</option>
          </select>
        </div>
      </div>
      <Input name="description" placeholder="Line description" required />
      <div className="flex flex-wrap gap-2">
        <Input name="qty" type="number" defaultValue={1} className="w-24" />
        <Input name="unit_price" type="number" defaultValue={100} className="w-32" />
        <select
          name="cost_code_id"
          className="border-input bg-background h-9 rounded-md border px-3 text-sm"
        >
          {codes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code} · {c.name}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="grid gap-1">
          <Label>Linked task</Label>
          <select
            name="task_id"
            className="border-input bg-background h-9 rounded-md border px-3 text-sm"
          >
            <option value="">—</option>
            {tasks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1">
          <Label>Expected delivery</Label>
          <Input name="expected_delivery" type="date" />
        </div>
      </div>
      <Button type="submit" disabled={pending}>
        Create & submit for approval
      </Button>
    </form>
  );
}
