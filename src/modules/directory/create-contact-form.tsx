"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createContactAction } from "@/modules/directory/actions";

export function CreateContactForm({ companyId }: { companyId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();

  return (
    <form
      className="grid max-w-md gap-2 border-t pt-4"
      action={(fd) =>
        start(async () => {
          await createContactAction(fd);
          router.refresh();
        })
      }
    >
      <input type="hidden" name="company_id" value={companyId} />
      <Label htmlFor="full_name">Add contact</Label>
      <Input id="full_name" name="full_name" placeholder="Full name" required />
      <Input name="email" type="email" placeholder="Email" />
      <Input name="job_title" placeholder="Job title" />
      <Button type="submit" size="sm" disabled={pending}>
        Add contact
      </Button>
    </form>
  );
}
