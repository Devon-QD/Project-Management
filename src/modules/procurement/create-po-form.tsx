"use client";

import { FileText } from "lucide-react";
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
import { createPOAction, submitPOAction } from "@/modules/procurement/actions";
import type { PurchaseOrderRow } from "@/modules/procurement/list-types";

type Props = {
  suppliers: { id: string; name: string }[];
  codes: { id: string; code: string; name: string }[];
  tasks: { id: string; title: string; project_id: string }[];
  projects: { id: string; name: string; code: string }[];
  defaultProjectId: string;
  onCreated?: (row: PurchaseOrderRow) => void;
};

export function AddPOButton(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="sm"
        onClick={() => setOpen(true)}
        data-testid="add-po"
      >
        <FileText />
        Add purchase order
      </Button>
      <AddPODialog {...props} open={open} onOpenChange={setOpen} />
    </>
  );
}

export function AddPODialog({
  suppliers,
  codes,
  tasks,
  projects,
  defaultProjectId,
  onCreated,
  open,
  onOpenChange,
}: Props & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const formId = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState(defaultProjectId);
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? "");
  const [currency, setCurrency] = useState<"USD" | "TTD">("USD");
  const [description, setDescription] = useState("");
  const [qty, setQty] = useState("1");
  const [unitPrice, setUnitPrice] = useState("100");
  const [costCodeId, setCostCodeId] = useState("");
  const [taskId, setTaskId] = useState("");
  const [expectedDelivery, setExpectedDelivery] = useState("");
  const projectTasks = tasks.filter((t) => t.project_id === projectId);

  function reset() {
    setError(null);
    setProjectId(defaultProjectId);
    setSupplierId(suppliers[0]?.id ?? "");
    setCurrency("USD");
    setDescription("");
    setQty("1");
    setUnitPrice("100");
    setCostCodeId("");
    setTaskId("");
    setExpectedDelivery("");
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const fd = new FormData();
    fd.set("project_id", projectId);
    fd.set("supplier_id", supplierId);
    fd.set("currency", currency);
    fd.set("description", description);
    fd.set("qty", qty);
    fd.set("unit_price", unitPrice);
    fd.set("cost_code_id", costCodeId);
    fd.set("task_id", taskId);
    fd.set("expected_delivery", expectedDelivery);
    start(async () => {
      const res = await createPOAction(fd);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const submitted = await submitPOAction(res.po.id);
      const po = submitted.ok ? submitted.po : res.po;
      const qtyN = Number(qty);
      const priceN = Number(unitPrice);
      const fx = po.fx_rate;
      const amount = qtyN * priceN;
      onCreated?.({
        id: po.id,
        number: po.number,
        project_id: po.project_id,
        supplier_id: po.supplier_id,
        supplier_name: suppliers.find((s) => s.id === po.supplier_id)?.name ?? "—",
        status: po.status,
        currency: po.currency,
        fx_rate: po.fx_rate,
        total: po.total,
        total_base: po.total_base,
        expected_delivery: po.expected_delivery,
        task_ids: po.task_ids,
        pr_id: po.pr_id,
        lines: po.lines?.length
          ? po.lines
          : [
              {
                id: "new",
                description,
                qty: qtyN,
                unit_price: priceN,
                cost_code_id: costCodeId,
                amount,
                amount_base: amount * fx,
              },
            ],
        deleteBlock: null,
        updateBlock: null,
        updated_at: po.updated_at ?? null,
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
        data-testid="add-po-dialog"
      >
        <DialogHeader>
          <DialogTitle>New purchase order</DialogTitle>
          <DialogDescription>
            Creates a PO and submits it for approval. Committed POs cannot be deleted.
          </DialogDescription>
        </DialogHeader>
        <form
          id={formId}
          className="flex flex-col gap-4"
          data-testid="create-po-form"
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
              onChange={(e) => {
                setProjectId(e.target.value);
                setTaskId("");
              }}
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
          <div className="grid gap-4 sm:grid-cols-2">
            <div className={formFieldClass}>
              <Label htmlFor={`${formId}-supplier`}>Supplier</Label>
              <Select
                id={`${formId}-supplier`}
                name="supplier_id"
                required
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                disabled={pending}
                className="rounded-none"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className={formFieldClass}>
              <Label htmlFor={`${formId}-currency`}>Currency</Label>
              <Select
                id={`${formId}-currency`}
                name="currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as "USD" | "TTD")}
                disabled={pending}
                className="rounded-none"
              >
                <option value="USD">USD (FX 6.8)</option>
                <option value="TTD">TTD</option>
              </Select>
            </div>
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
              data-testid="po-description"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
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
              <Label htmlFor={`${formId}-price`}>Unit price</Label>
              <Input
                id={`${formId}-price`}
                name="unit_price"
                type="number"
                min="0"
                step="any"
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                disabled={pending}
                className="rounded-none"
                aria-label="Unit price"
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
              data-testid="po-cost-code"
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
          <div className="grid gap-4 sm:grid-cols-2">
            <div className={formFieldClass}>
              <Label htmlFor={`${formId}-task`}>Linked task</Label>
              <Select
                id={`${formId}-task`}
                name="task_id"
                value={taskId}
                onChange={(e) => setTaskId(e.target.value)}
                disabled={pending}
                className="rounded-none"
              >
                <option value="">—</option>
                {projectTasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </Select>
            </div>
            <div className={formFieldClass}>
              <Label htmlFor={`${formId}-delivery`}>Expected delivery</Label>
              <Input
                id={`${formId}-delivery`}
                name="expected_delivery"
                type="date"
                value={expectedDelivery}
                onChange={(e) => setExpectedDelivery(e.target.value)}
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
            data-testid="add-po-submit"
          >
            {pending ? "Creating…" : "Create & submit"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export { AddPOButton as CreatePOForm };
