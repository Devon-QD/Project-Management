"use client";

import { Building2 } from "lucide-react";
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
import { Select } from "@/components/ui/select";
import { formFieldClass } from "@/lib/control-styles";
import { createCompanyAction } from "@/modules/directory/actions";
import {
  COMPANY_TYPE_OPTIONS,
  type CompanyTypeOption,
  type DirectoryCompany,
} from "@/modules/directory/company-types";

export function AddCompanyButton({
  onCreated,
}: {
  onCreated?: (company: DirectoryCompany) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="sm"
        onClick={() => setOpen(true)}
        data-testid="add-company"
      >
        <Building2 />
        Add company
      </Button>
      <AddCompanyDialog open={open} onOpenChange={setOpen} onCreated={onCreated} />
    </>
  );
}

export function AddCompanyDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (company: DirectoryCompany) => void;
}) {
  const formId = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [companyType, setCompanyType] = useState<CompanyTypeOption>("client");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [city, setCity] = useState("");

  function reset() {
    setError(null);
    setName("");
    setCompanyType("client");
    setEmail("");
    setPhone("");
    setCity("");
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const fd = new FormData();
    fd.set("name", name);
    fd.set("company_type", companyType);
    fd.set("email", email);
    fd.set("phone", phone);
    fd.set("city", city);
    start(async () => {
      const res = await createCompanyAction(fd);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onCreated?.(res.company);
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
        data-testid="add-company-dialog"
      >
        <DialogHeader>
          <DialogTitle>Add company</DialogTitle>
          <DialogDescription>
            Clients, contractors, consultants, and suppliers.
          </DialogDescription>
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
            <Label htmlFor={`${formId}-name`}>Name</Label>
            <Input
              id={`${formId}-name`}
              name="name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={pending}
              className="rounded-none"
            />
          </div>
          <div className={formFieldClass}>
            <Label htmlFor={`${formId}-type`}>Type</Label>
            <Select
              id={`${formId}-type`}
              name="company_type"
              value={companyType}
              onChange={(e) => setCompanyType(e.target.value as CompanyTypeOption)}
              disabled={pending}
              className="rounded-none"
            >
              {COMPANY_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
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
              <Label htmlFor={`${formId}-city`}>City</Label>
              <Input
                id={`${formId}-city`}
                name="city"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                disabled={pending}
                className="rounded-none"
              />
            </div>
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
          <Button type="submit" form={formId} disabled={pending} data-testid="add-company-submit">
            {pending ? "Creating…" : "Create"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Pages still import the previous name. */
export { AddCompanyButton as CreateCompanyForm };
