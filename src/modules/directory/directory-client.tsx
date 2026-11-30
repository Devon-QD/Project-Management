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
import { Button, buttonVariants } from "@/components/ui/button";
import { CardFooter, densePadClass, floatSurfaceClass } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { formFieldClass } from "@/lib/control-styles";
import { cn } from "@/lib/utils";
import { updateCompanyAction } from "@/modules/directory/actions";
import {
  COMPANY_TYPE_OPTIONS,
  type CompanyTypeOption,
  type DirectoryCompany,
} from "@/modules/directory/company-types";
import { AddCompanyButton } from "@/modules/directory/create-company-form";
import { DirectoryEntryMenu } from "@/modules/directory/directory-entry-menu";

type Props = {
  initialCompanies: DirectoryCompany[];
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
};

function toRow(c: DirectoryCompany): DirectoryCompany {
  return {
    id: c.id,
    name: c.name,
    company_type: c.company_type,
    email: c.email,
    phone: c.phone,
    city: c.city,
  };
}

export function DirectoryClient({
  initialCompanies,
  canCreate,
  canEdit,
  canDelete,
}: Props) {
  const formId = useId();
  const [companies, setCompanies] = useState(initialCompanies.map(toRow));
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const [name, setName] = useState("");
  const [companyType, setCompanyType] = useState<CompanyTypeOption>("client");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [city, setCity] = useState("");

  const selected = companies.find((c) => c.id === selectedId) ?? null;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? companies.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.company_type.toLowerCase().includes(q) ||
            (c.city?.toLowerCase().includes(q) ?? false) ||
            (c.email?.toLowerCase().includes(q) ?? false)
        )
      : companies;
    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  }, [companies, query]);

  function fillForm(c: DirectoryCompany) {
    setName(c.name);
    setCompanyType(c.company_type);
    setEmail(c.email ?? "");
    setPhone(c.phone ?? "");
    setCity(c.city ?? "");
  }

  function selectCompany(c: DirectoryCompany) {
    setSelectedId(c.id);
    fillForm(c);
    setMessage(null);
  }

  useEffect(() => {
    if (selectedId && !companies.some((c) => c.id === selectedId)) {
      setSelectedId(null);
    }
  }, [companies, selectedId]);

  const dirty =
    selected != null &&
    (name.trim() !== selected.name ||
      companyType !== selected.company_type ||
      email !== (selected.email ?? "") ||
      phone !== (selected.phone ?? "") ||
      city !== (selected.city ?? ""));

  function saveEdit() {
    if (!selected) return;
    start(async () => {
      const res = await updateCompanyAction({
        id: selected.id,
        expected: { name: selected.name, company_type: selected.company_type, email: selected.email, phone: selected.phone, city: selected.city },
        name: name.trim(),
        company_type: companyType,
        email,
        phone,
        city,
      });
      if (!res.ok) {
        setMessage("message" in res && res.message ? res.message : res.error);
        return;
      }
      const row = toRow(res.company);
      setCompanies((list) => list.map((c) => (c.id === row.id ? row : c)));
      fillForm(row);
      setMessage("Saved.");
    });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)] lg:items-start">
      <section
        data-testid="directory-list"
        className={cn(floatSurfaceClass, densePadClass, "min-w-0 overflow-x-auto")}
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <h2 className="font-heading text-foreground text-base font-semibold">
              Companies
            </h2>
            <p className="text-muted-foreground text-xs">
              {filtered.length} of {companies.length}
            </p>
          </div>
          {canCreate ? (
            <AddCompanyButton
              onCreated={(company) => {
                const row = toRow(company);
                setCompanies((list) => [row, ...list.filter((c) => c.id !== row.id)]);
                selectCompany(row);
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
            placeholder="Search name, type, or city"
            aria-label="Search companies"
            className="rounded-none pl-8"
          />
        </div>
        <table className={dataTableCompactClass}>
          <thead className={dataTableHeadClass}>
            <tr>
              <th className={dataTableThClass}>Name</th>
              <th className={dataTableThClass}>Type</th>
              <th className={dataTableThClass}>City</th>
              <th className={dataTableThClass}>Email</th>
              <th className={dataTableThClass}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className={dataTableEmptyClass}>
                  {companies.length === 0
                    ? "No companies yet. Add a company to get started."
                    : "No companies match that search."}
                </td>
              </tr>
            ) : (
              filtered.map((c) => {
                const isSelected = c.id === selectedId;
                return (
                  <tr
                    key={c.id}
                    data-testid="directory-row"
                    data-company-id={c.id}
                    data-company-name={c.name}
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
                      selectCompany(c);
                    }}
                  >
                    <td className={`${dataTableTdClass} font-medium`}>
                      <Link
                        href={`/directory/${c.id}`}
                        className="underline-offset-2 hover:underline"
                      >
                        {c.name}
                      </Link>
                    </td>
                    <td className={`${dataTableTdClass} capitalize`}>{c.company_type}</td>
                    <td className={dataTableTdClass}>{c.city ?? "—"}</td>
                    <td className={dataTableTdClass}>{c.email ?? "—"}</td>
                    <td
                      className={`${dataTableTdClass} text-right`}
                      data-row-action
                    >
                      <DirectoryEntryMenu
                        kind="company"
                        id={c.id}
                        name={c.name}
                        canDelete={canDelete}
                        onDeleted={() => {
                          setCompanies((list) => list.filter((x) => x.id !== c.id));
                          if (selectedId === c.id) setSelectedId(null);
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
        data-testid="directory-edit-panel"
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
            data-testid="directory-edit-form"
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
                <p className="text-muted-foreground mt-0.5 text-xs capitalize">
                  {selected.company_type}
                  {selected.city ? ` · ${selected.city}` : ""}
                </p>
              </div>
              <DirectoryEntryMenu
                kind="company"
                id={selected.id}
                name={selected.name}
                canDelete={canDelete}
                onDeleted={() => {
                  setCompanies((list) => list.filter((x) => x.id !== selected.id));
                  setSelectedId(null);
                }}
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
                    className="rounded-none"
                    aria-label={`Edit name for ${selected.name}`}
                  />
                </div>
                <div className={formFieldClass}>
                  <Label htmlFor={`${formId}-type`}>Type</Label>
                  <Select
                    id={`${formId}-type`}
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
                <div className={formFieldClass}>
                  <Label htmlFor={`${formId}-email`}>Email</Label>
                  <Input
                    id={`${formId}-email`}
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={pending}
                    className="rounded-none"
                  />
                </div>
                <div className={formFieldClass}>
                  <Label htmlFor={`${formId}-phone`}>Phone</Label>
                  <Input
                    id={`${formId}-phone`}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    disabled={pending}
                    className="rounded-none"
                  />
                </div>
                <div className={formFieldClass}>
                  <Label htmlFor={`${formId}-city`}>City</Label>
                  <Input
                    id={`${formId}-city`}
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    disabled={pending}
                    className="rounded-none"
                  />
                </div>
                <CardFooter>
                  <Button type="submit" disabled={pending || !name.trim() || !dirty}>
                    {pending ? "Saving…" : "Save"}
                  </Button>
                  <Link
                    href={`/directory/${selected.id}`}
                    className={buttonVariants({ variant: "outline" })}
                  >
                    Open
                  </Link>
                </CardFooter>
              </>
            ) : (
              <p className="text-muted-foreground text-sm">
                You can view this company. Editing needs directory.edit.
              </p>
            )}
          </form>
        ) : (
          <div className="text-muted-foreground flex flex-col items-start gap-3 py-8">
            <p className="text-sm">Select a company to edit its name or details.</p>
          </div>
        )}
      </section>
    </div>
  );
}
