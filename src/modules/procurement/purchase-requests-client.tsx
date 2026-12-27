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
  decidePRAction,
  deletePRAction,
  submitPRAction,
  updatePRAction,
} from "@/modules/procurement/actions";
import { AddPRButton } from "@/modules/procurement/create-pr-form";
import {
  LineItemsEditor,
  blankLine,
  linesPayload,
  type DraftLine,
} from "@/modules/procurement/line-items-editor";
import type { PurchaseRequestRow } from "@/modules/procurement/list-types";
import { StatusChip } from "@/components/status-chip";
import { statusLabel } from "@/lib/status-label";

export type { PurchaseRequestRow };

type Props = {
  initialPrs: PurchaseRequestRow[];
  projects: { id: string; name: string; code: string }[];
  codes: { id: string; code: string; name: string }[];
  suppliers: { id: string; name: string }[];
  defaultProjectId: string;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
};

function estTotal(pr: PurchaseRequestRow) {
  return pr.items.reduce((s, i) => s + i.qty * i.est_unit_price_base, 0);
}

const draftLines = (pr: PurchaseRequestRow): DraftLine[] =>
  pr.items.map((i) => ({
    ...blankLine(i.cost_code_id),
    description: i.description,
    qty: String(i.qty),
    unit: i.unit,
    price: String(i.est_unit_price_base),
  }));

export function PurchaseRequestsClient({
  initialPrs,
  projects,
  codes,
  suppliers,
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
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [deliverBy, setDeliverBy] = useState("");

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
    setTitle(pr.title);
    setLines(draftLines(pr));
    setSupplierId("");
    setDeliverBy("");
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

  const dirty =
    selected != null &&
    (title.trim() !== selected.title ||
      linesPayload(lines) !== linesPayload(draftLines(selected)));

  const blocked = selected?.deleteBlock ?? null;

  function saveEdit() {
    if (!selected) return;
    const fd = new FormData();
    fd.set("id", selected.id);
    fd.set("title", title);
    fd.set("lines", linesPayload(lines));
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
      setMessage(
        selected.status === "approved"
          ? "Saved. It has gone back for approval because it changed."
          : "Saved."
      );
    });
  }

  function setStatus(id: string, status: string, patch: Partial<PurchaseRequestRow> = {}) {
    setPrs((list) => list.map((p) => (p.id === id ? { ...p, status, ...patch } : p)));
  }

  function decide(decision: "approved" | "rejected") {
    if (!selected) return;
    const id = selected.id;
    start(async () => {
      const res = await decidePRAction(id, decision);
      if (!res.ok) return setMessage(res.error);
      setStatus(id, decision, { updated_at: res.pr.updated_at ?? null });
      setMessage(decision === "approved" ? "Approved." : "Rejected.");
    });
  }

  function convert() {
    if (!selected) return;
    const id = selected.id;
    start(async () => {
      const res = await convertPRAction(id, {
        supplier_id: supplierId,
        expected_delivery: deliverBy || null,
      });
      if (!res.ok) return setMessage(res.error);
      setStatus(id, res.pr?.status ?? "converted", {
        deleteBlock: `This purchase request is linked to purchase order ${res.po.number}.`,
      });
      setMessage(`${res.po.number} was created as a draft. Submit it for approval on Purchase orders.`);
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
            className="rounded-md pl-8"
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
                    <td className={dataTableTdClass}><StatusChip status={pr.status} /></td>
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
                  {statusLabel(selected.status)}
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
                    className="rounded-md"
                    aria-label="Title"
                  />
                </div>
                <LineItemsEditor
                  lines={lines}
                  onChange={setLines}
                  codes={codes}
                  disabled={pending || Boolean(blocked)}
                  withUnit
                  testPrefix="pr-edit"
                />
                <CardFooter>
                  <Button
                    type="submit"
                    disabled={pending || !title.trim() || !dirty || Boolean(blocked)}
                  >
                    {pending ? "Saving…" : "Save"}
                  </Button>
                  {selected.status === "draft" || selected.status === "rejected" ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={pending || dirty}
                      onClick={() =>
                        start(async () => {
                          const res = await submitPRAction(selected.id);
                          if (!res.ok) return setMessage(res.error);
                          setStatus(selected.id, "submitted");
                          setMessage("Sent for approval.");
                        })
                      }
                    >
                      Send for approval
                    </Button>
                  ) : null}
                </CardFooter>
              </>
            ) : (
              <p className="text-muted-foreground text-sm">
                You can view this request. You do not have permission to change it.
              </p>
            )}

            {selected.status === "submitted" && selected.canApprove ? (
              <div className="flex flex-wrap gap-2 border-t pt-4">
                <Button type="button" disabled={pending || dirty} onClick={() => decide("approved")}>
                  Approve
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending || dirty}
                  onClick={() => decide("rejected")}
                >
                  Reject
                </Button>
              </div>
            ) : null}
            {selected.status === "submitted" && !selected.canApprove ? (
              <p className="text-muted-foreground border-t pt-4 text-sm">
                Waiting for approval. It can become a purchase order after that.
              </p>
            ) : null}

            {selected.status === "approved" && canEdit && !blocked ? (
              <div className="space-y-3 border-t pt-4">
                <h3 className="text-sm font-semibold">Make a purchase order</h3>
                <div className={formFieldClass}>
                  <Label htmlFor={`${formId}-supplier`}>Supplier</Label>
                  <Select
                    id={`${formId}-supplier`}
                    value={supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    disabled={pending}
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
                  <Label htmlFor={`${formId}-deliver`}>Expected delivery</Label>
                  <Input
                    id={`${formId}-deliver`}
                    type="date"
                    value={deliverBy}
                    onChange={(e) => setDeliverBy(e.target.value)}
                    disabled={pending}
                  />
                </div>
                <Button
                  type="button"
                  disabled={pending || dirty || !supplierId}
                  data-testid="pr-convert"
                  onClick={convert}
                >
                  Make purchase order
                </Button>
              </div>
            ) : null}
          </form>
        ) : (
          <div className="text-muted-foreground flex flex-col items-start gap-3 py-8">
            <p className="text-sm">Choose a request to see its details.</p>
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
