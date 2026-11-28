"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useState, useTransition } from "react";
import { Search } from "lucide-react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { ConflictDialog, isConflictResult } from "@/components/live/conflict-dialog";
import {
  dataTableCompactClass,
  dataTableEmptyClass,
  dataTableHeadClass,
  dataTableRowClass,
  dataTableTdClass,
  dataTableThClass,
} from "@/components/data-table-styles";
import { LineItemMenu } from "@/components/line-item-menu";
import { Button, buttonVariants } from "@/components/ui/button";
import { CardFooter, densePadClass, floatSurfaceClass } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { formFieldClass } from "@/lib/control-styles";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  deletePOAction,
  submitPOAction,
  updatePOAction,
} from "@/modules/procurement/actions";
import { AddPOButton } from "@/modules/procurement/create-po-form";
import type { PurchaseOrderRow } from "@/modules/procurement/list-types";

export type { PurchaseOrderRow };

type Props = {
  initialOrders: PurchaseOrderRow[];
  suppliers: { id: string; name: string }[];
  codes: { id: string; code: string; name: string }[];
  tasks: { id: string; title: string; project_id: string }[];
  projects: { id: string; name: string; code: string }[];
  defaultProjectId: string;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
};

export function PurchaseOrdersClient({
  initialOrders,
  suppliers,
  codes,
  tasks,
  projects,
  defaultProjectId,
  canCreate,
  canEdit,
  canDelete,
}: Props) {
  const formId = useId();
  const [orders, setOrders] = useState(initialOrders);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [blockReason, setBlockReason] = useState<string | null>(null);

  const [supplierId, setSupplierId] = useState("");
  const [description, setDescription] = useState("");
  const [qty, setQty] = useState("1");
  const [unitPrice, setUnitPrice] = useState("0");
  const [costCodeId, setCostCodeId] = useState("");
  const [taskId, setTaskId] = useState("");
  const [expectedDelivery, setExpectedDelivery] = useState("");

  const selected = orders.find((p) => p.id === selectedId) ?? null;
  const projectTasks = tasks.filter((t) =>
    selected ? t.project_id === selected.project_id : false
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? orders.filter(
          (p) =>
            p.number.toLowerCase().includes(q) ||
            p.status.toLowerCase().includes(q) ||
            (p.closeOut && "close-out".includes(q)) ||
            p.supplier_name.toLowerCase().includes(q) ||
            (projects.find((x) => x.id === p.project_id)?.code
              .toLowerCase()
              .includes(q) ?? false)
        )
      : orders;
    return list;
  }, [orders, query, projects]);

  function fillForm(po: PurchaseOrderRow) {
    const line = po.lines[0];
    setSupplierId(po.supplier_id);
    setDescription(line?.description ?? "");
    setQty(String(line?.qty ?? 1));
    setUnitPrice(String(line?.unit_price ?? 0));
    setCostCodeId(line?.cost_code_id ?? codes[0]?.id ?? "");
    setTaskId(po.task_ids[0] ?? "");
    setExpectedDelivery(po.expected_delivery ?? "");
  }

  function selectPO(po: PurchaseOrderRow) {
    setSelectedId(po.id);
    fillForm(po);
    setMessage(null);
  }

  useEffect(() => {
    if (selectedId && !orders.some((p) => p.id === selectedId)) {
      setSelectedId(null);
    }
  }, [orders, selectedId]);

  const line = selected?.lines[0];
  const dirty =
    selected != null &&
    (supplierId !== selected.supplier_id ||
      description !== (line?.description ?? "") ||
      Number(qty) !== (line?.qty ?? 1) ||
      Number(unitPrice) !== (line?.unit_price ?? 0) ||
      costCodeId !== (line?.cost_code_id ?? "") ||
      taskId !== (selected.task_ids[0] ?? "") ||
      expectedDelivery !== (selected.expected_delivery ?? ""));

  const updateBlocked = selected?.updateBlock ?? null;

  function saveEdit() {
    if (!selected) return;
    const fd = new FormData();
    fd.set("id", selected.id);
    fd.set("supplier_id", supplierId);
    fd.set("description", description);
    fd.set("qty", qty);
    fd.set("unit_price", unitPrice);
    fd.set("cost_code_id", costCodeId);
    fd.set("task_id", taskId);
    fd.set("expected_delivery", expectedDelivery);
    if (selected.updated_at) fd.set("expected_updated_at", selected.updated_at);
    start(async () => {
      const res = await updatePOAction(fd);
      if (!res.ok) {
        if (isConflictResult(res)) setConflictOpen(true);
        setMessage("message" in res && res.message ? res.message : res.error);
        return;
      }
      const row: PurchaseOrderRow = {
        ...selected,
        supplier_id: res.po.supplier_id,
        supplier_name:
          suppliers.find((s) => s.id === res.po.supplier_id)?.name ??
          selected.supplier_name,
        status: res.po.status,
        total: res.po.total,
        total_base: res.po.total_base,
        expected_delivery: res.po.expected_delivery,
        task_ids: res.po.task_ids,
        lines: res.po.lines,
        updated_at: res.po.updated_at ?? selected.updated_at,
      };
      setOrders((list) => list.map((p) => (p.id === row.id ? row : p)));
      fillForm(row);
      setMessage("Saved.");
    });
  }

  function onDeleteClick(po: PurchaseOrderRow) {
    selectPO(po);
    if (po.deleteBlock) setBlockReason(po.deleteBlock);
    else setConfirmOpen(true);
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)] lg:items-start">
      <ConflictDialog
        open={conflictOpen}
        onOpenChange={setConflictOpen}
        entityLabel={selected?.number}
        onReload={() => {
          if (!selected) return;
          fillForm(selected);
        }}
      />
      <section
        data-testid="po-list"
        className={cn(floatSurfaceClass, densePadClass, "min-w-0 overflow-x-auto")}
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <h2 className="font-heading text-foreground text-base font-semibold">
              Purchase orders
            </h2>
            <p className="text-muted-foreground text-xs">
              {filtered.length} of {orders.length}
            </p>
          </div>
          {canCreate ? (
            <AddPOButton
              suppliers={suppliers}
              codes={codes}
              tasks={tasks}
              projects={projects}
              defaultProjectId={defaultProjectId}
              onCreated={(row) => {
                setOrders((list) => [row, ...list.filter((p) => p.id !== row.id)]);
                selectPO(row);
              }}
            />
          ) : null}
        </div>
        <div className="relative mb-3">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search PO, supplier, or project"
            aria-label="Search purchase orders"
            className="rounded-none pl-8"
          />
        </div>
        <table className={dataTableCompactClass} data-testid="po-table">
          <thead className={dataTableHeadClass}>
            <tr>
              <th className={dataTableThClass}>PO</th>
              <th className={dataTableThClass}>Project</th>
              <th className={dataTableThClass}>Supplier</th>
              <th className={dataTableThClass}>Status</th>
              <th className={dataTableThClass}>Currency</th>
              <th className={dataTableThClass}>TT$</th>
              <th className={dataTableThClass}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className={dataTableEmptyClass}>
                  {orders.length === 0
                    ? "No purchase orders yet."
                    : "No purchase orders match that search."}
                </td>
              </tr>
            ) : (
              filtered.map((po) => {
                const isSelected = po.id === selectedId;
                return (
                  <tr
                    key={po.id}
                    data-testid="po-row"
                    data-po-id={po.id}
                    data-po-number={po.number}
                    aria-selected={isSelected}
                    className={cn(
                      dataTableRowClass,
                      "cursor-pointer",
                      isSelected && "bg-muted/70"
                    )}
                    onClick={(e) => {
                      if (
                        (e.target as HTMLElement).closest(
                          "a,button,input,[data-row-action]"
                        )
                      )
                        return;
                      if (window.getSelection()?.toString()) return;
                      selectPO(po);
                    }}
                  >
                    <td className={`${dataTableTdClass} font-medium`}>
                      <Link
                        href={`/procurement/orders/${po.id}`}
                        className="font-mono text-xs underline-offset-2 hover:underline"
                      >
                        {po.number}
                      </Link>
                    </td>
                    <td className={dataTableTdClass}>
                      {projects.find((p) => p.id === po.project_id)?.code ?? "—"}
                    </td>
                    <td className={dataTableTdClass}>{po.supplier_name}</td>
                    <td className={dataTableTdClass}>
                      {po.status}
                      {po.closeOut ? (
                        <span
                          className="text-muted-foreground"
                          data-testid="po-close-out"
                        >
                          {" "}
                          · close-out
                        </span>
                      ) : null}
                    </td>
                    <td className={dataTableTdClass}>
                      {po.currency} {po.total.toFixed(2)} @ {po.fx_rate}
                    </td>
                    <td className={dataTableTdClass}>
                      {formatMoney(po.total_base)}
                    </td>
                    <td className={`${dataTableTdClass} text-right`} data-row-action>
                      <LineItemMenu
                        label={po.number}
                        testId="po-row-menu"
                        canEdit={canEdit}
                        onEdit={() => selectPO(po)}
                        canDelete={canDelete}
                        deleteDisabled={pending}
                        onDelete={() => onDeleteClick(po)}
                      />
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </section>

      <section
        data-testid="po-edit-panel"
        className={cn(
          floatSurfaceClass,
          densePadClass,
          "flex min-w-0 flex-col lg:sticky lg:top-5"
        )}
      >
        {message ? (
          <p
            className="border-border bg-muted/40 mb-4 border px-3 py-2 text-sm"
            role="status"
          >
            {message}
          </p>
        ) : null}

        {selected ? (
          <form
            id={formId}
            className="flex flex-col gap-4"
            data-testid="po-edit-form"
            onSubmit={(e) => {
              e.preventDefault();
              saveEdit();
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-heading text-foreground text-base font-semibold">
                  {selected.number}
                </h2>
                <p className="text-muted-foreground mt-0.5 text-xs">
                  {selected.supplier_name} · {selected.status}
                  {selected.closeOut ? " · close-out" : ""}
                </p>
              </div>
              <LineItemMenu
                label={selected.number}
                testId="po-row-menu"
                canEdit={canEdit}
                onEdit={() => selectPO(selected)}
                canDelete={canDelete}
                deleteDisabled={pending}
                onDelete={() => onDeleteClick(selected)}
              />
            </div>

            {updateBlocked ? (
              <p
                className="border-border bg-muted/40 border px-3 py-2 text-sm"
                role="status"
              >
                {updateBlocked}
              </p>
            ) : null}

            {canEdit ? (
              <>
                <div className={formFieldClass}>
                  <Label htmlFor={`${formId}-supplier`}>Supplier</Label>
                  <Select
                    id={`${formId}-supplier`}
                    value={supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    disabled={pending || Boolean(updateBlocked)}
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
                  <Label htmlFor={`${formId}-description`}>Line description</Label>
                  <Input
                    id={`${formId}-description`}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    disabled={pending || Boolean(updateBlocked)}
                    className="rounded-none"
                    aria-label={`Edit description for ${selected.number}`}
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className={formFieldClass}>
                    <Label htmlFor={`${formId}-qty`}>Qty</Label>
                    <Input
                      id={`${formId}-qty`}
                      type="number"
                      min="0"
                      step="any"
                      value={qty}
                      onChange={(e) => setQty(e.target.value)}
                      disabled={pending || Boolean(updateBlocked)}
                      className="rounded-none"
                      aria-label="Quantity"
                    />
                  </div>
                  <div className={formFieldClass}>
                    <Label htmlFor={`${formId}-price`}>Unit price</Label>
                    <Input
                      id={`${formId}-price`}
                      type="number"
                      min="0"
                      step="any"
                      value={unitPrice}
                      onChange={(e) => setUnitPrice(e.target.value)}
                      disabled={pending || Boolean(updateBlocked)}
                      className="rounded-none"
                      aria-label="Unit price"
                    />
                  </div>
                </div>
                <div className={formFieldClass}>
                  <Label htmlFor={`${formId}-code`}>Cost code</Label>
                  <Select
                    id={`${formId}-code`}
                    value={costCodeId}
                    onChange={(e) => setCostCodeId(e.target.value)}
                    disabled={pending || Boolean(updateBlocked)}
                    className="rounded-none"
                    aria-label="Cost code"
                  >
                    {codes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} · {c.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className={formFieldClass}>
                  <Label htmlFor={`${formId}-task`}>Linked task</Label>
                  <Select
                    id={`${formId}-task`}
                    value={taskId}
                    onChange={(e) => setTaskId(e.target.value)}
                    disabled={pending || Boolean(updateBlocked)}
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
                    type="date"
                    value={expectedDelivery}
                    onChange={(e) => setExpectedDelivery(e.target.value)}
                    disabled={pending || Boolean(updateBlocked)}
                    className="rounded-none"
                  />
                </div>
                <CardFooter>
                  <Button
                    type="submit"
                    disabled={
                      pending || !description.trim() || !dirty || Boolean(updateBlocked)
                    }
                  >
                    {pending ? "Saving…" : "Save"}
                  </Button>
                  {selected.status === "draft" ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const res = await submitPOAction(selected.id);
                          if (!res.ok) {
                            setMessage(res.error);
                            return;
                          }
                          const row: PurchaseOrderRow = {
                            ...selected,
                            status: res.po.status,
                          };
                          setOrders((list) =>
                            list.map((p) => (p.id === row.id ? row : p))
                          );
                          setMessage("Submitted for approval.");
                        })
                      }
                    >
                      Submit for approval
                    </Button>
                  ) : null}
                  <Link
                    href={`/procurement/orders/${selected.id}`}
                    className={buttonVariants({ variant: "outline" })}
                  >
                    Open
                  </Link>
                </CardFooter>
              </>
            ) : (
              <p className="text-muted-foreground text-sm">
                You can view this purchase order. Editing needs procurement.edit.
              </p>
            )}
          </form>
        ) : (
          <div className="text-muted-foreground flex flex-col items-start gap-3 py-8">
            <p className="text-sm">Select a purchase order to edit it.</p>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmOpen && selected != null && !selected.deleteBlock}
        onOpenChange={setConfirmOpen}
        title="Delete purchase order?"
        description={
          selected
            ? `“${selected.number}” will be removed. Committed financial history is never deleted.`
            : undefined
        }
        confirmLabel={pending ? "Deleting…" : "Delete"}
        destructive
        loading={pending}
        onConfirm={() => {
          if (!selected) return;
          const id = selected.id;
          start(async () => {
            const res = await deletePOAction(id);
            if (!res.ok) {
              setConfirmOpen(false);
              setBlockReason(res.error);
              return;
            }
            setConfirmOpen(false);
            setOrders((list) => list.filter((p) => p.id !== id));
          });
        }}
      />
      <ConfirmDialog
        open={Boolean(blockReason)}
        onOpenChange={(open) => {
          if (!open) setBlockReason(null);
        }}
        title="Can't delete"
        description={blockReason ?? undefined}
        confirmLabel="OK"
        onConfirm={() => setBlockReason(null)}
      />
    </div>
  );
}
