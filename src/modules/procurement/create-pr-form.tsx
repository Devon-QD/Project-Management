"use client";

import { ClipboardList } from "lucide-react";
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
import { createPRAction, submitPRAction } from "@/modules/procurement/actions";
import type { PurchaseRequestRow } from "@/modules/procurement/list-types";

type Props = {
  projects: { id: string; name: string; code: string }[];
  codes: { id: string; code: string; name: string }[];
  defaultProjectId: string;
  onCreated?: (row: PurchaseRequestRow) => void;
};

export function AddPRButton(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="sm"
        onClick={() => setOpen(true)}
        data-testid="add-pr"
      >
        <ClipboardList />
        Add request
      </Button>
      <AddPRDialog {...props} open={open} onOpenChange={setOpen} />
    </>
  );
}

export function AddPRDialog({
  projects,
  codes,
  defaultProjectId,
  onCreated,
  open,
  onOpenChange,
}: Props & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const formId = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState(defaultProjectId);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [qty, setQty] = useState("1");
  const [unit, setUnit] = useState("ea");
  const [estPrice, setEstPrice] = useState("1000");
  const [costCodeId, setCostCodeId] = useState("");

  function reset() {
    setError(null);
    setProjectId(defaultProjectId);
    setTitle("");
    setDescription("");
    setQty("1");
    setUnit("ea");
    setEstPrice("1000");
    setCostCodeId("");
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const fd = new FormData();
    fd.set("project_id", projectId);
    fd.set("title", title);
    fd.set("description", description);
    fd.set("qty", qty);
    fd.set("unit", unit);
    fd.set("est_price", estPrice);
    fd.set("cost_code_id", costCodeId);
    start(async () => {
      const res = await createPRAction(fd);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      await submitPRAction(res.pr.id);
      onCreated?.({
        id: res.pr.id,
        title: res.pr.title,
        project_id: res.pr.project_id,
        status: "submitted",
        items: res.pr.items,
        deleteBlock: null,
        updated_at: res.pr.updated_at ?? null,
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
        className="gap-4 rounded-none p-4 sm:max-w-lg"
        showCloseButton
        data-testid="add-pr-dialog"
      >
        <DialogHeader>
          <DialogTitle>New purchase request</DialogTitle>
          <DialogDescription>
            Request materials before converting to a PO.
          </DialogDescription>
        </DialogHeader>
        <form
          id={formId}
          className="flex flex-col gap-4"
          data-testid="create-pr-form"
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
            <Label htmlFor={`${formId}-project`}>Project</Label>
            <Select
              id={`${formId}-project`}
              name="project_id"
              required
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              disabled={pending}
              className="rounded-none"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code ? `${p.code} · ` : ""}
                  {p.name}
                </option>
              ))}
            </Select>
          </div>
          <div className={formFieldClass}>
            <Label htmlFor={`${formId}-title`}>Title</Label>
            <Input
              id={`${formId}-title`}
              name="title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={pending}
              className="rounded-none"
              data-testid="pr-title"
            />
          </div>
          <div className={formFieldClass}>
            <Label htmlFor={`${formId}-description`}>Line description</Label>
            <Input
              id={`${formId}-description`}
              name="description"
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={pending}
              className="rounded-none"
              data-testid="pr-description"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className={formFieldClass}>
              <Label htmlFor={`${formId}-qty`}>Qty</Label>
              <Input
                id={`${formId}-qty`}
                name="qty"
                type="number"
                min="0"
                step="any"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                disabled={pending}
                className="rounded-none"
                aria-label="Quantity"
              />
            </div>
            <div className={formFieldClass}>
              <Label htmlFor={`${formId}-unit`}>Unit</Label>
              <Input
                id={`${formId}-unit`}
                name="unit"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                disabled={pending}
                className="rounded-none"
                aria-label="Unit"
              />
            </div>
            <div className={formFieldClass}>
              <Label htmlFor={`${formId}-price`}>Est. unit TT$</Label>
              <Input
                id={`${formId}-price`}
                name="est_price"
                type="number"
                min="0"
                step="any"
                value={estPrice}
                onChange={(e) => setEstPrice(e.target.value)}
                disabled={pending}
                className="rounded-none"
                aria-label="Estimated unit price TT$"
              />
            </div>
          </div>
          <div className={formFieldClass}>
            <Label htmlFor={`${formId}-code`}>Cost code</Label>
            <Select
              id={`${formId}-code`}
              name="cost_code_id"
              required
              value={costCodeId}
              onChange={(e) => setCostCodeId(e.target.value)}
              disabled={pending}
              className="rounded-none"
              aria-label="Cost code"
              data-testid="pr-cost-code"
            >
              <option value="" disabled>
                Cost code
              </option>
              {codes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.name}
                </option>
              ))}
            </Select>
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
            data-testid="pr-submit"
          >
            {pending ? "Submitting…" : "Submit PR"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export { AddPRButton as CreatePRForm };
