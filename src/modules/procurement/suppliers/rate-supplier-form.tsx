"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { rateSupplierAction } from "@/modules/procurement/suppliers/actions";

export function RateSupplierForm({
  companyId,
  rating,
}: {
  companyId: string;
  rating: number;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  return (
    <form
      className="flex max-w-sm flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const value = Number(fd.get("rating"));
        start(async () => {
          await rateSupplierAction(companyId, value);
          router.refresh();
        });
      }}
    >
      <div className="grid gap-1">
        <Label htmlFor="rating">Update rating (0–5)</Label>
        <Input
          id="rating"
          name="rating"
          type="number"
          min={0}
          max={5}
          step={0.1}
          defaultValue={rating}
        />
      </div>
      <Button type="submit" size="sm" disabled={pending}>
        Save rating
      </Button>
    </form>
  );
}
