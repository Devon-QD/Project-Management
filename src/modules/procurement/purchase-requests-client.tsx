"use client";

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
import { Button } from "@/components/ui/button";
import { CardFooter, densePadClass, floatSurfaceClass } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { formFieldClass } from "@/lib/control-styles";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  convertPRAction,
  deletePRAction,
  updatePRAction,
} from "@/modules/procurement/actions";
import { AddPRButton } from "@/modules/procurement/create-pr-form";
import type { PurchaseRequestRow } from "@/modules/procurement/list-types";

export type { PurchaseRequestRow };

type Props = {
  initialPrs: PurchaseRequestRow[];
  projects: { id: string; name: string; code: string }[];
  codes: { id: string; code: string; name: string }[];
  defaultProjectId: string;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
};

function estTotal(pr: PurchaseRequestRow) {
  return pr.items.reduce((s, i) => s + i.qty * i.est_unit_price_base, 0);
}

export function PurchaseRequestsClient({
  initialPrs,
  projects,
  codes,
  defaultProjectId,
  canCreate,
  canEdit,
  canDelete,
}: Props) {
  const formId = useId();
  const [prs, setPrs] = useState(initialPrs);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [blockReason, setBlockReason] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [qty, setQty] = useState("1");
  const [unit, setUnit] = useState("ea");
  const [estPrice, setEstPrice] = useState("0");
  const [costCodeId, setCostCodeId] = useState("");

  const selected = prs.find((p) => p.id === selectedId) ?? null;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? prs.filter(
          (p) =>
            p.title.toLowerCase().includes(q) ||
            p.status.toLowerCase().includes(q) ||
            (projects.find((x) => x.id === p.project_id)?.code
              .toLowerCase()
              .includes(q) ?? false)
        )
      : prs;
    return list;
  }, [prs, query, projects]);

  function fillForm(pr: PurchaseRequestRow) {
    const item = pr.items[0];
    setTitle(pr.title);
    setDescription(item?.description ?? "");
    setQty(String(item?.qty ?? 1));
    setUnit(item?.unit ?? "ea");
    setEstPrice(String(item?.est_unit_price_base ?? 0));
    setCostCodeId(item?.cost_code_id ?? codes[0]?.id ?? "");
  }

  function selectPR(pr: PurchaseRequestRow) {
    setSelectedId(pr.id);
    fillForm(pr);
    setMessage(null);
  }

  useEffect(() => {
    if (selectedId && !prs.some((p) => p.id === selectedId)) {
      setSelectedId(null);
    }
  }, [prs, selectedId]);

  const item = selected?.items[0];
  const dirty =
    selected != null &&
    (title.trim() !== selected.title ||
      description !== (item?.description ?? "") ||
      Number(qty) !== (item?.qty ?? 1) ||
      unit !== (item?.unit ?? "ea") ||
      Number(estPrice) !== (item?.est_unit_price_base ?? 0) ||
      costCodeId !== (item?.cost_code_id ?? ""));

  const blocked = selected?.deleteBlock ?? null;

  function saveEdit() {
    if (!selected) return;
    const fd = new FormData();
    fd.set("id", selected.id);
    fd.set("title", title);
    fd.set("description", description);
    fd.set("qty", qty);
    fd.set("unit", unit);
    fd.set("est_price", estPrice);
    fd.set("cost_code_id", costCodeId);
    if (selected.updated_at) fd.set("expected_updated_at", selected.updated_at);
    start(async () => {
      const res = await updatePRAction(fd);
      if (!res.ok) {
        if (isConflictResult(res)) setConflictOpen(true);
        setMessage("message" in res && res.message ? res.message : res.error);
        return;
      }
      const row: PurchaseRequestRow = {
        ...selected,
        title: res.pr.title,
        status: res.pr.status,
        items: res.pr.items,
        deleteBlock: selected.deleteBlock,
        updated_at: res.pr.updated_at ?? selected.updated_at,
      };
      setPrs((list) => list.map((p) => (p.id === row.id ? row : p)));
      fillForm(row);
      setMessage("Saved.");
    });
  }

  function onDeleteClick(pr: PurchaseRequestRow) {
    selectPR(pr);
    if (pr.deleteBlock) setBlockReason(pr.deleteBlock);
    else setConfirmOpen(true);
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)] lg:items-start">
      <ConflictDialog
        open={conflictOpen}
        onOpenChange={setConflictOpen}
        entityLabel={selected?.title}
        onReload={() => {
          if (!selected) return;
          fillForm(selected);
        }}
      />
      <section
        data-testid="pr-list"
        className={cn(floatSurfaceClass, densePadClass, "min-w-0 overflow-x-auto")}
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <h2 className="font-heading text-foreground text-base font-semibold">
              Purchase requests
            </h2>
            <p className="text-muted-foreground text-xs">
              {filtered.length} of {prs.length}
            </p>
          </div>
          {canCreate ? (
            <AddPRButton
              projects={projects}
              codes={codes}
              defaultProjectId={defaultProjectId}
              onCreated={(row) => {
                setPrs((list) => [row, ...list.filter((p) => p.id !== row.id)]);
                selectPR(row);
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
            placeholder="Search title or project"
            aria-label="Search purchase requests"
            className="rounded-none pl-8"
          />
        </div>
        <table className={dataTableCompactClass} data-testid="pr-table">
          <thead className={dataTableHeadClass}>
            <tr>
              <th className={dataTableThClass}>Title</th>
              <th className={dataTableThClass}>Project</th>
              <th className={dataTableThClass}>Status</th>
              <th className={dataTableThClass}>Items</th>
              <th className={dataTableThClass}>Est. TT$</th>
              <th className={dataTableThClass}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className={dataTableEmptyClass}>
                  {prs.length === 0
                    ? "No purchase requests yet."
                    : "No purchase requests match that search."}
                </td>
              </tr>
            ) : (
              filtered.map((pr) => {
                const isSelected = pr.id === selectedId;
                return (
                  <tr
                    key={pr.id}
                    data-testid={`pr-row-${pr.id}`}
                    data-pr-title={pr.title}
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
                      selectPR(pr);
                    }}
                  >
                    <td className={`${dataTableTdClass} font-medium`}>{pr.title}</td>
                    <td className={dataTableTdClass}>
                      {projects.find((p) => p.id === pr.project_id)?.code ?? "—"}
                    </td>
                    <td className={dataTableTdClass}>{pr.status}</td>
                    <td className={dataTableTdClass}>{pr.items.length}</td>
                    <td className={dataTableTdClass}>{formatMoney(estTotal(pr))}</td>
                    <td className={`${dataTableTdClass} text-right`} data-row-action>
                      <LineItemMenu
                        label={pr.title}
                        testId="pr-row-menu"
                        canEdit={canEdit}
                        onEdit={() => selectPR(pr)}
                        canDelete={canDelete}
                        deleteDisabled={pending}
                        onDelete={() => onDeleteClick(pr)}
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
        data-testid="pr-edit-panel"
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
            data-testid="pr-edit-form"
            onSubmit={(e) => {
              e.preventDefault();
              saveEdit();
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-heading text-foreground text-base font-semibold">
                  {selected.title}
                </h2>
                <p className="text-muted-foreground mt-0.5 text-xs">
                  {projects.find((p) => p.id === selected.project_id)?.code ?? "—"} ·{" "}
                  {selected.status}
                </p>
              </div>
              <LineItemMenu
                label={selected.title}
                testId="pr-row-menu"
                canEdit={canEdit}
                onEdit={() => selectPR(selected)}
                canDelete={canDelete}
                deleteDisabled={pending}
                onDelete={() => onDeleteClick(selected)}
              />
            </div>

            {blocked ? (
              <p
                className="border-border bg-muted/40 border px-3 py-2 text-sm"
                role="status"
              >
                {blocked}
              </p>
            ) : null}

            {canEdit ? (
              <>
                <div className={formFieldClass}>
                  <Label htmlFor={`${formId}-title`}>Title</Label>
                  <Input
                    id={`${formId}-title`}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    disabled={pending || Boolean(blocked)}
                    className="rounded-none"
                    aria-label="Title"
                  />
                </div>
                <div className={formFieldClass}>
                  <Label htmlFor={`${formId}-description`}>Line description</Label>
                  <Input
                    id={`${formId}-description`}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    disabled={pending || Boolean(blocked)}
                    className="rounded-none"
                    aria-label="Line description"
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
                      disabled={pending || Boolean(blocked)}
                      className="rounded-none"
                      aria-label="Quantity"
                    />
                  </div>
                  <div className={formFieldClass}>
                    <Label htmlFor={`${formId}-unit`}>Unit</Label>
                    <Input
                      id={`${formId}-unit`}
                      value={unit}
                      onChange={(e) => setUnit(e.target.value)}
                      disabled={pending || Boolean(blocked)}
                      className="rounded-none"
                      aria-label="Unit"
                    />
                  </div>
                </div>
                <div className={formFieldClass}>
                  <Label htmlFor={`${formId}-price`}>Est. unit TT$</Label>
                  <Input
                    id={`${formId}-price`}
                    type="number"
                    min="0"
                    step="any"
                    value={estPrice}
                    onChange={(e) => setEstPrice(e.target.value)}
                    disabled={pending || Boolean(blocked)}
                    className="rounded-none"
                    aria-label="Estimated unit price TT$"
                  />
                </div>
                <div className={formFieldClass}>
                  <Label htmlFor={`${formId}-code`}>Cost code</Label>
                  <Select
                    id={`${formId}-code`}
                    value={costCodeId}
                    onChange={(e) => setCostCodeId(e.target.value)}
                    disabled={pending || Boolean(blocked)}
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
                <CardFooter>
                  <Button
                    type="submit"
                    disabled={pending || !title.trim() || !dirty || Boolean(blocked)}
                  >
                    {pending ? "Saving…" : "Save"}
                  </Button>
                  {!blocked ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={pending}
                      data-testid="pr-convert"
                      onClick={() =>
                        start(async () => {
                          const res = await convertPRAction(selected.id);
                          if (!res.ok) {
                            setMessage(res.error);
                            return;
                          }
                          const row: PurchaseRequestRow = {
                            ...selected,
                            status: res.pr?.status ?? "converted",
                            deleteBlock: res.po
                              ? `This purchase request is linked to purchase order ${res.po.number}.`
                              : selected.deleteBlock,
                          };
                          setPrs((list) =>
                            list.map((p) => (p.id === row.id ? row : p))
                          );
                          setMessage(`Converted to ${res.po.number}.`);
                        })
                      }
                    >
                      Convert to PO
                    </Button>
                  ) : null}
                </CardFooter>
              </>
            ) : (
              <p className="text-muted-foreground text-sm">
                You can view this request. Editing needs procurement.edit.
              </p>
            )}
          </form>
        ) : (
          <div className="text-muted-foreground flex flex-col items-start gap-3 py-8">
            <p className="text-sm">Select a purchase request to edit it.</p>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmOpen && selected != null && !selected.deleteBlock}
        onOpenChange={setConfirmOpen}
        title="Delete purchase request?"
        description={
          selected
            ? `“${selected.title}” will be removed. This cannot be undone from the UI.`
            : undefined
        }
        confirmLabel={pending ? "Deleting…" : "Delete"}
        destructive
        loading={pending}
        onConfirm={() => {
          if (!selected) return;
          const id = selected.id;
          start(async () => {
            const res = await deletePRAction(id);
            if (!res.ok) {
              setConfirmOpen(false);
              setBlockReason(res.error);
              return;
            }
            setConfirmOpen(false);
            setPrs((list) => list.filter((p) => p.id !== id));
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
