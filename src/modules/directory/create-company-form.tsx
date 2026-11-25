"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createCompanyAction } from "@/modules/directory/actions";

export function CreateCompanyForm() {
  const router = useRouter();
  const [pending, start] = useTransition();

  return (
    <form
      className="grid max-w-xl gap-3 rounded-md border p-4"
      action={(fd) =>
        start(async () => {
          const res = await createCompanyAction(fd);
          if (res.ok) router.refresh();
        })
      }
    >
      <h2 className="font-semibold">Add company</h2>
      <div className="grid gap-2">
        <Label htmlFor="name">Name</Label>
        <Input id="name" name="name" required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="company_type">Type</Label>
        <select
          id="company_type"
          name="company_type"
          defaultValue="client"
          className="border-input bg-background h-9 rounded-md border px-3 text-sm"
        >
          <option value="client">Client</option>
          <option value="consultant">Consultant</option>
          <option value="contractor">Contractor</option>
          <option value="supplier">Supplier</option>
          <option value="other">Other</option>
        </select>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="email">Email</Label>
          <Input id="email" name="email" type="email" />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="city">City</Label>
          <Input id="city" name="city" />
        </div>
      </div>
      <Button type="submit" disabled={pending}>
        Create
      </Button>
    </form>
  );
}
