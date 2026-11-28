"use client";

import { UserPlus } from "lucide-react";
import { useId, useState, useTransition, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formFieldClass } from "@/lib/control-styles";
import { createContactAction } from "@/modules/directory/actions";
import type { DirectoryContact } from "@/modules/directory/company-types";

export function AddContactButton({
  companyId,
  onCreated,
}: {
  companyId: string;
  onCreated?: (contact: DirectoryContact) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="sm"
        onClick={() => setOpen(true)}
        data-testid="add-contact"
      >
        <UserPlus />
        Add contact
      </Button>
      <AddContactDialog
        open={open}
        onOpenChange={setOpen}
        companyId={companyId}
        onCreated={onCreated}
      />
    </>
  );
}

export function AddContactDialog({
  open,
  onOpenChange,
  companyId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  onCreated?: (contact: DirectoryContact) => void;
}) {
  const formId = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [jobTitle, setJobTitle] = useState("");

  function reset() {
    setError(null);
    setFullName("");
    setEmail("");
    setPhone("");
    setJobTitle("");
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const fd = new FormData();
    fd.set("company_id", companyId);
    fd.set("full_name", fullName);
    fd.set("email", email);
    fd.set("phone", phone);
    fd.set("job_title", jobTitle);
    start(async () => {
      const res = await createContactAction(fd);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onCreated?.(res.contact);
      reset();
      onOpenChange(false);
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent
        className="gap-4 rounded-none p-4 sm:max-w-md"
        showCloseButton
        data-testid="add-contact-dialog"
      >
        <DialogHeader>
          <DialogTitle>Add contact</DialogTitle>
          <DialogDescription>People at this company.</DialogDescription>
        </DialogHeader>
        <form id={formId} className="flex flex-col gap-4" onSubmit={submit}>
          {error ? (
            <div
              className="border-destructive/40 bg-destructive/5 text-destructive border px-3 py-2.5 text-sm"
              role="alert"
            >
              {error}
            </div>
          ) : null}
          <div className={formFieldClass}>
            <Label htmlFor={`${formId}-name`}>Full name</Label>
            <Input
              id={`${formId}-name`}
              name="full_name"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              disabled={pending}
              className="rounded-none"
            />
          </div>
          <div className={formFieldClass}>
            <Label htmlFor={`${formId}-title`}>Job title</Label>
            <Input
              id={`${formId}-title`}
              name="job_title"
              value={jobTitle}
              onChange={(e) => setJobTitle(e.target.value)}
              disabled={pending}
              className="rounded-none"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className={formFieldClass}>
              <Label htmlFor={`${formId}-email`}>Email</Label>
              <Input
                id={`${formId}-email`}
                name="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={pending}
                className="rounded-none"
              />
            </div>
            <div className={formFieldClass}>
              <Label htmlFor={`${formId}-phone`}>Phone</Label>
              <Input
                id={`${formId}-phone`}
                name="phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                disabled={pending}
                className="rounded-none"
              />
            </div>
          </div>
        </form>
        <DialogFooter className="rounded-none">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={pending} data-testid="add-contact-submit">
            {pending ? "Adding…" : "Add contact"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Pages still import the previous name. */
export { AddContactButton as CreateContactForm };
