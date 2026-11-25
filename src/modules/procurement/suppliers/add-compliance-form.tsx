"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { addComplianceAction } from "@/modules/procurement/suppliers/actions";

export function AddComplianceForm({ companyId }: { companyId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();

  return (
    <form
      className="grid max-w-md gap-2 border-t pt-4"
      action={(fd) =>
        start(async () => {
          await addComplianceAction(fd);
          router.refresh();
        })
      }
    >
      <input type="hidden" name="company_id" value={companyId} />
      <Label>Add compliance document</Label>
      <Input name="title" placeholder="Title" required />
      <Input name="doc_type" placeholder="Type (insurance, vat…)" required />
      <Input name="expiry_date" type="date" />
      <Button type="submit" size="sm" disabled={pending}>
        Add
      </Button>
    </form>
  );
}
