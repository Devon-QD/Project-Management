"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { ConflictDialog, isConflictResult } from "@/components/live/conflict-dialog";
import { LineItemMenu } from "@/components/line-item-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatIsoDate, formatMoney } from "@/lib/format";
import {
  deleteCostEntryAction,
  updateCostEntryAction,
} from "@/modules/budget/cost-actions";

export type CostEntryRow = {
  id: string;
  entry_date: string;
  description: string;
  cost_code_id: string;
  amount_base: number;
  po_id: string | null;
  deleteBlock: string | null;
  updated_at?: string | null;
};

type Props = {
  projectId: string;
  entries: CostEntryRow[];
  codes: { id: string; code: string; name: string }[];
  canEdit: boolean;
};

const selectClass =
  "border-input bg-background h-9 rounded-md border px-3 text-sm";

export function CostEntriesTable({
  projectId,
  entries,
  codes,
  canEdit,
}: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [blockReason, setBlockReason] = useState<string | null>(null);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmRow = entries.find((e) => e.id === confirmId) ?? null;
  const codeById = new Map(codes.map((c) => [c.id, c]));

  return (
    <>
      <table className="w-full text-left text-sm" data-testid="cost-table">
        <thead>
          <tr className="border-b">
            <th className="py-2">Date</th>
            <th className="py-2">Description</th>
            <th className="py-2">Cost code</th>
            <th className="py-2">Amount</th>
            {canEdit ? (
              <th className="py-2">
                <span className="sr-only">Actions</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {entries.length === 0 ? (
            <tr>
              <td
                colSpan={canEdit ? 5 : 4}
                className="text-muted-foreground py-4"
              >
                No cost entries yet.
              </td>
            </tr>
          ) : (
            entries.map((e) => {
              const editing = editingId === e.id;
              return (
                <tr
                  key={e.id}
                  className="border-b align-top"
                  data-testid={`cost-row-${e.id}`}
                  data-cost-description={e.description}
                >
                  {editing ? (
                    <td className="py-2" colSpan={4}>
                      <form
                        className="flex max-w-3xl flex-wrap gap-2 py-1"
                        data-testid="cost-edit-form"
                        action={(fd) =>
                          start(async () => {
                            const res = await updateCostEntryAction(fd);
                            if (!res.ok) {
                              if (isConflictResult(res)) setConflictOpen(true);
                              setError(
                                "message" in res && res.message
                                  ? res.message
                                  : res.error
                              );
                              return;
                            }
                            setError(null);
                            setEditingId(null);
                            router.refresh();
                          })
                        }
                      >
                        <input type="hidden" name="id" value={e.id} />
                        <input type="hidden" name="project_id" value={projectId} />
                        {e.updated_at ? (
                          <input
                            type="hidden"
                            name="expected_updated_at"
                            value={e.updated_at}
                          />
                        ) : null}
                        <Input
                          name="description"
                          defaultValue={e.description}
                          required
                          className="min-w-40 flex-1"
                          aria-label="Description"
                        />
                        <select
                          name="cost_code_id"
                          required
                          defaultValue={e.cost_code_id}
                          aria-label="Cost code"
                          className={selectClass}
                          disabled={Boolean(e.po_id)}
                        >
                          {codes.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.code} · {c.name}
                            </option>
                          ))}
                        </select>
                        <Input
                          name="entry_date"
                          type="date"
                          defaultValue={e.entry_date}
                          aria-label="Entry date"
                          className="w-40"
                        />
                        <Input
                          name="amount"
                          type="number"
                          min="0"
                          step="any"
                          defaultValue={e.amount_base}
                          required
                          className="w-28"
                          aria-label="Amount"
                          readOnly={Boolean(e.po_id)}
                        />
                        <Button
                          type="submit"
                          size="sm"
                          className="rounded-md"
                          disabled={pending}
                        >
                          {pending ? "Saving…" : "Save"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="rounded-md"
                          onClick={() => setEditingId(null)}
                        >
                          Cancel
                        </Button>
                      </form>
                    </td>
                  ) : (
                    <>
                      <td className="py-2 whitespace-nowrap">{formatIsoDate(e.entry_date)}</td>
                      <td className="py-2">{e.description}</td>
                      <td className="py-2 font-mono text-xs">
                        {codeById.get(e.cost_code_id)?.code ?? "—"}
                      </td>
                      <td className="py-2">{formatMoney(e.amount_base)}</td>
                    </>
                  )}
                  {canEdit ? (
                    <td className="py-2" data-row-action>
                      <LineItemMenu
                        label={e.description}
                        testId="cost-row-menu"
                        canEdit
                        onEdit={() => {
                          setError(null);
                          setEditingId(e.id);
                        }}
                        canDelete
                        deleteDisabled={pending}
                        onDelete={() => {
                          setError(null);
                          if (e.deleteBlock) setBlockReason(e.deleteBlock);
                          else setConfirmId(e.id);
                        }}
                      />
                    </td>
                  ) : null}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
      {error ? (
        <p className="text-destructive mt-2 text-xs" role="alert">
          {error}
        </p>
      ) : null}
      <ConflictDialog
        open={conflictOpen}
        onOpenChange={setConflictOpen}
        entityLabel="cost entry"
        onReload={() => router.refresh()}
      />
      <ConfirmDialog
        open={Boolean(confirmRow)}
        onOpenChange={(open) => {
          if (!open) setConfirmId(null);
        }}
        title="Delete cost entry?"
        description={
          confirmRow
            ? `“${confirmRow.description}” will be removed. This cannot be undone from the UI.`
            : undefined
        }
        confirmLabel={pending ? "Deleting…" : "Delete"}
        destructive
        loading={pending}
        onConfirm={() => {
          if (!confirmRow) return;
          const id = confirmRow.id;
          start(async () => {
            const res = await deleteCostEntryAction(id);
            if (!res.ok) {
              setConfirmId(null);
              setBlockReason(res.error);
              return;
            }
            setConfirmId(null);
            router.refresh();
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
    </>
  );
}
