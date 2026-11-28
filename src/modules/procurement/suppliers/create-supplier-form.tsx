"use client";

import { Truck } from "lucide-react";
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
import type { SupplierListRow } from "@/modules/procurement/list-types";
import { createSupplierAction } from "@/modules/procurement/suppliers/actions";

export function AddSupplierButton({
  onCreated,
}: {
  onCreated?: (row: SupplierListRow) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="sm"
        onClick={() => setOpen(true)}
        data-testid="add-supplier"
      >
        <Truck />
        Add supplier
      </Button>
      <AddSupplierDialog open={open} onOpenChange={setOpen} onCreated={onCreated} />
    </>
  );
}

export function AddSupplierDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (row: SupplierListRow) => void;
}) {
  const formId = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [city, setCity] = useState("");

  function reset() {
    setError(null);
    setName("");
    setEmail("");
    setCity("");
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const fd = new FormData();
    fd.set("name", name);
    fd.set("email", email);
    fd.set("city", city);
    start(async () => {
      const res = await createSupplierAction(fd);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const s = res.supplier;
      onCreated?.({
        id: s.id,
        name: s.name,
        email: s.email,
        phone: s.phone,
        city: s.city,
        rating: s.scorecard.rating,
        on_time_pct: s.scorecard.on_time_pct,
        spend_base: s.scorecard.spend_base,
        open_pos: s.scorecard.open_pos,
        late_deliveries: s.scorecard.late_deliveries,
      });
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
        data-testid="add-supplier-dialog"
      >
        <DialogHeader>
          <DialogTitle>Add supplier</DialogTitle>
          <DialogDescription>
            Scorecards start empty until purchase orders land.
          </DialogDescription>
        </DialogHeader>
        <form
          id={formId}
          className="flex flex-col gap-4"
          data-testid="create-supplier-form"
          onSubmit={submit}
        >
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
          <Button
            type="submit"
            form={formId}
            disabled={pending}
            data-testid="add-supplier-submit"
          >
            {pending ? "Creating…" : "Create"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Pages still import the previous name. */
export { AddSupplierButton as CreateSupplierForm };
