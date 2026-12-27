"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useState, useTransition } from "react";
import { Search } from "lucide-react";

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
import { formFieldClass } from "@/lib/control-styles";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { updateCompanyAction } from "@/modules/directory/actions";
import { DirectoryDeleteDialog } from "@/modules/directory/delete-entry-button";
import type { SupplierListRow } from "@/modules/procurement/list-types";
import { AddSupplierButton } from "@/modules/procurement/suppliers/create-supplier-form";

type Props = {
  initialSuppliers: SupplierListRow[];
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
};

export type { SupplierListRow };

export function SuppliersClient({
  initialSuppliers,
  canCreate,
  canEdit,
  canDelete,
}: Props) {
  const formId = useId();
  const [suppliers, setSuppliers] = useState(initialSuppliers);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [city, setCity] = useState("");

  const selected = suppliers.find((s) => s.id === selectedId) ?? null;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? suppliers.filter(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            (s.city?.toLowerCase().includes(q) ?? false) ||
            (s.email?.toLowerCase().includes(q) ?? false)
        )
      : suppliers;
    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  }, [suppliers, query]);

  function fillForm(s: SupplierListRow) {
    setName(s.name);
    setEmail(s.email ?? "");
    setPhone(s.phone ?? "");
    setCity(s.city ?? "");
  }

  function selectSupplier(s: SupplierListRow) {
    setSelectedId(s.id);
    fillForm(s);
    setMessage(null);
  }

  useEffect(() => {
    if (selectedId && !suppliers.some((s) => s.id === selectedId)) {
      setSelectedId(null);
    }
  }, [suppliers, selectedId]);

  const dirty =
    selected != null &&
    (name.trim() !== selected.name ||
      email !== (selected.email ?? "") ||
      phone !== (selected.phone ?? "") ||
      city !== (selected.city ?? ""));

  function saveEdit() {
    if (!selected) return;
    start(async () => {
      const res = await updateCompanyAction({
        id: selected.id,
        expected: { name: selected.name, email: selected.email, phone: selected.phone, city: selected.city },
        name: name.trim(),
        company_type: "supplier",
        email,
        phone,
        city,
      });
      if (!res.ok) {
        setMessage("message" in res && res.message ? res.message : res.error);
        return;
      }
      const row: SupplierListRow = {
        ...selected,
        name: res.company.name,
        email: res.company.email,
        phone: res.company.phone,
        city: res.company.city,
      };
      setSuppliers((list) => list.map((s) => (s.id === row.id ? row : s)));
      fillForm(row);
      setMessage("Saved.");
    });
  }

  function removeSupplier(id: string) {
    setSuppliers((list) => list.filter((s) => s.id !== id));
    if (selectedId === id) setSelectedId(null);
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)] lg:items-start">
      <section
        data-testid="suppliers-list"
        className={cn(floatSurfaceClass, densePadClass, "min-w-0 overflow-x-auto")}
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <h2 className="font-heading text-foreground text-base font-semibold">
              Suppliers
            </h2>
            <p className="text-muted-foreground text-xs">
              {filtered.length} of {suppliers.length}
            </p>
          </div>
          {canCreate ? (
            <AddSupplierButton
              onCreated={(row) => {
                setSuppliers((list) => [row, ...list.filter((s) => s.id !== row.id)]);
                selectSupplier(row);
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
            placeholder="Search name or city"
            aria-label="Search suppliers"
            className="rounded-md pl-8"
          />
        </div>
        <table className={dataTableCompactClass}>
          <thead className={dataTableHeadClass}>
            <tr>
              <th className={dataTableThClass}>Supplier</th>
              <th className={dataTableThClass}>Rating</th>
              <th className={dataTableThClass}>On-time %</th>
              <th className={dataTableThClass}>Spend (TT$)</th>
              <th className={dataTableThClass}>Open POs</th>
              <th className={dataTableThClass}>Late</th>
              <th className={dataTableThClass}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className={dataTableEmptyClass}>
                  {suppliers.length === 0
                    ? "No suppliers yet. Add a supplier to get started."
                    : "No suppliers match that search."}
                </td>
              </tr>
            ) : (
              filtered.map((s) => {
                const isSelected = s.id === selectedId;
                return (
                  <tr
                    key={s.id}
                    data-testid="supplier-row"
                    data-supplier-id={s.id}
                    data-supplier-name={s.name}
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
                      selectSupplier(s);
                    }}
                  >
                    <td className={`${dataTableTdClass} font-medium`}>
                      <Link
                        href={`/procurement/suppliers/${s.id}`}
                        className="underline-offset-2 hover:underline"
                      >
                        {s.name}
                      </Link>
                      <div className="text-muted-foreground text-xs">
                        {s.city ?? "—"}
                      </div>
                    </td>
                    <td className={dataTableTdClass}>{s.rating > 0 ? s.rating.toFixed(1) : "—"}</td>
                    <td className={dataTableTdClass}>
                      {s.on_time_pct == null ? "—" : `${s.on_time_pct}%`}
                    </td>
                    <td className={dataTableTdClass}>
                      {formatMoney(s.spend_base, "TTD")}
                    </td>
                    <td className={dataTableTdClass}>{s.open_pos}</td>
                    <td className={dataTableTdClass}>{s.late_deliveries}</td>
                    <td className={`${dataTableTdClass} text-right`} data-row-action>
                      <LineItemMenu
                        label={s.name}
                        testId="supplier-row-menu"
                        canEdit={canEdit}
                        onEdit={() => selectSupplier(s)}
                        canDelete={canDelete}
                        onDelete={() => {
                          selectSupplier(s);
                          setConfirmOpen(true);
                        }}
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
        data-testid="suppliers-edit-panel"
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
            data-testid="suppliers-edit-form"
            onSubmit={(e) => {
              e.preventDefault();
              saveEdit();
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-heading text-foreground text-base font-semibold">
                  {selected.name}
                </h2>
                <p className="text-muted-foreground mt-0.5 text-xs">
                  {selected.rating > 0 ? `Rated ${selected.rating.toFixed(1)}` : "Not rated"}
                  {selected.on_time_pct == null ? "" : ` · ${selected.on_time_pct}% on time`}
                  {selected.city ? ` · ${selected.city}` : ""}
                </p>
              </div>
              <LineItemMenu
                label={selected.name}
                testId="supplier-row-menu"
                canEdit={canEdit}
                onEdit={() => selectSupplier(selected)}
                canDelete={canDelete}
                onDelete={() => setConfirmOpen(true)}
              />
            </div>

            {canEdit ? (
              <>
                <div className={formFieldClass}>
                  <Label htmlFor={`${formId}-name`}>Name</Label>
                  <Input
                    id={`${formId}-name`}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={pending}
                    className="rounded-md"
                    aria-label={`Edit name for ${selected.name}`}
                  />
                </div>
                <div className={formFieldClass}>
                  <Label htmlFor={`${formId}-email`}>Email</Label>
                  <Input
                    id={`${formId}-email`}
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={pending}
                    className="rounded-md"
                  />
                </div>
                <div className={formFieldClass}>
                  <Label htmlFor={`${formId}-phone`}>Phone</Label>
                  <Input
                    id={`${formId}-phone`}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    disabled={pending}
                    className="rounded-md"
                  />
                </div>
                <div className={formFieldClass}>
                  <Label htmlFor={`${formId}-city`}>City</Label>
                  <Input
                    id={`${formId}-city`}
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    disabled={pending}
                    className="rounded-md"
                  />
                </div>
                <CardFooter>
                  <Button type="submit" disabled={pending || !name.trim() || !dirty}>
                    {pending ? "Saving…" : "Save"}
                  </Button>
                  <Link
                    href={`/procurement/suppliers/${selected.id}`}
                    className={buttonVariants({ variant: "outline" })}
                  >
                    Open
                  </Link>
                </CardFooter>
              </>
            ) : (
              <p className="text-muted-foreground text-sm">
                You can view this supplier. Editing needs directory.edit.
              </p>
            )}
          </form>
        ) : (
          <div className="text-muted-foreground flex flex-col items-start gap-3 py-8">
            <p className="text-sm">Select a supplier to edit its name or details.</p>
          </div>
        )}
      </section>

      {selected ? (
        <DirectoryDeleteDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          kind="company"
          id={selected.id}
          name={selected.name}
          onDeleted={() => removeSupplier(selected.id)}
        />
      ) : null}
    </div>
  );
}
