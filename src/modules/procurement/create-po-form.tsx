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
import {
  LineItemsEditor,
  blankLine,
  linesPayload,
  type DraftLine,
} from "@/modules/procurement/line-items-editor";
import { TaskPicker } from "@/modules/tasks/task-picker";

type Props = {
  suppliers: { id: string; name: string }[];
  codes: { id: string; code: string; name: string }[];
  tasks: { id: string; title: string; project_id: string }[];
  projects: { id: string; name: string; code: string }[];
  defaultProjectId: string;
  usdRate: number;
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
  usdRate,
  onCreated,
  open,
  onOpenChange,
}: Props & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const formId = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState(defaultProjectId);
  const [supplierId, setSupplierId] = useState("");
  const [currency, setCurrency] = useState<"USD" | "TTD">("TTD");
  const [fxRate, setFxRate] = useState(String(usdRate));
  const [lines, setLines] = useState<DraftLine[]>(() => [blankLine()]);
  const [taskId, setTaskId] = useState("");
  const [expectedDelivery, setExpectedDelivery] = useState("");
  const projectTasks = tasks.filter((t) => t.project_id === projectId);

  function reset() {
    setError(null);
    setProjectId(defaultProjectId);
    setSupplierId("");
    setCurrency("TTD");
    setFxRate(String(usdRate));
    setLines([blankLine()]);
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
    fd.set("fx_rate", currency === "USD" ? fxRate : "1");
    fd.set("lines", linesPayload(lines));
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
        lines: po.lines,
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
        className="max-h-[90dvh] gap-4 overflow-y-auto rounded-md p-4 sm:max-w-lg"
        showCloseButton
        data-testid="add-po-dialog"
      >
        <DialogHeader>
          <DialogTitle>New purchase order</DialogTitle>
          <DialogDescription>
            It goes for approval as soon as you create it. The people who can approve it are told.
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
              className="rounded-md"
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
                className="rounded-md"
              >
                <option value="" disabled>
                  Choose a supplier
                </option>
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
                className="rounded-md"
              >
                <option value="TTD">TT$</option>
                <option value="USD">US$</option>
              </Select>
            </div>
          </div>
          {currency === "USD" ? (
            <div className={formFieldClass}>
              <Label htmlFor={`${formId}-fx`}>TT$ for one US$</Label>
              <Input
                id={`${formId}-fx`}
                type="number"
                min="0"
                step="any"
                required
                value={fxRate}
                onChange={(e) => setFxRate(e.target.value)}
                disabled={pending}
                className="rounded-md"
              />
            </div>
          ) : null}
          <LineItemsEditor
            lines={lines}
            onChange={setLines}
            codes={codes}
            disabled={pending}
            currency={currency === "USD" ? "US$" : "TT$"}
            testPrefix="po"
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className={formFieldClass}>
              <Label htmlFor={`${formId}-task`}>Linked task</Label>
              <input type="hidden" name="task_id" value={taskId} />
              <TaskPicker
                id={`${formId}-task`}
                label="Linked task"
                tasks={projectTasks}
                value={taskId}
                onChange={setTaskId}
                disabled={pending}
                noneLabel="—"
              />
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
                className="rounded-md"
              />
            </div>
          </div>
        </form>
        <DialogFooter className="rounded-md">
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
            {pending ? "Creating…" : "Create and send for approval"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export { AddPOButton as CreatePOForm };
