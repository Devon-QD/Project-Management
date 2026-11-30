"use client";

import { useId, useState, useTransition } from "react";

import { dataListEmptyClass, dataListRowClass } from "@/components/data-table-styles";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardFooter,
  CardHeader,
  CardTitle,
  densePadClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { formFieldClass } from "@/lib/control-styles";
import { cn } from "@/lib/utils";
import {
  updateCompanyAction,
  updateContactAction,
} from "@/modules/directory/actions";
import {
  COMPANY_TYPE_OPTIONS,
  type CompanyTypeOption,
  type DirectoryCompany,
  type DirectoryContact,
} from "@/modules/directory/company-types";
import { AddContactButton } from "@/modules/directory/create-contact-form";
import { DirectoryEntryMenu } from "@/modules/directory/directory-entry-menu";

type Props = {
  company: DirectoryCompany;
  contacts: DirectoryContact[];
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
};

export function CompanyDetailClient({
  company: initialCompany,
  contacts: initialContacts,
  canCreate,
  canEdit,
  canDelete,
}: Props) {
  const formId = useId();
  const contactFormId = useId();
  const [company, setCompany] = useState(initialCompany);
  const [contacts, setContacts] = useState(initialContacts);
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);

  const [name, setName] = useState(initialCompany.name);
  const [companyType, setCompanyType] = useState<CompanyTypeOption>(
    initialCompany.company_type
  );
  const [email, setEmail] = useState(initialCompany.email ?? "");
  const [phone, setPhone] = useState(initialCompany.phone ?? "");
  const [city, setCity] = useState(initialCompany.city ?? "");

  const [selectedContactId, setSelectedContactId] = useState<string | null>(
    initialContacts[0]?.id ?? null
  );
  const selectedContact =
    contacts.find((c) => c.id === selectedContactId) ?? null;
  const [contactName, setContactName] = useState(
    initialContacts[0]?.full_name ?? ""
  );
  const [contactEmail, setContactEmail] = useState(
    initialContacts[0]?.email ?? ""
  );
  const [contactPhone, setContactPhone] = useState(
    initialContacts[0]?.phone ?? ""
  );
  const [contactTitle, setContactTitle] = useState(
    initialContacts[0]?.job_title ?? ""
  );

  const companyDirty =
    name.trim() !== company.name ||
    companyType !== company.company_type ||
    email !== (company.email ?? "") ||
    phone !== (company.phone ?? "") ||
    city !== (company.city ?? "");

  const contactDirty =
    selectedContact != null &&
    (contactName.trim() !== selectedContact.full_name ||
      contactEmail !== (selectedContact.email ?? "") ||
      contactPhone !== (selectedContact.phone ?? "") ||
      contactTitle !== (selectedContact.job_title ?? ""));

  function selectContact(c: DirectoryContact) {
    setSelectedContactId(c.id);
    setContactName(c.full_name);
    setContactEmail(c.email ?? "");
    setContactPhone(c.phone ?? "");
    setContactTitle(c.job_title ?? "");
    setMessage(null);
  }

  function saveCompany() {
    start(async () => {
      const res = await updateCompanyAction({
        id: company.id,
        expected: { name: company.name, company_type: company.company_type, email: company.email, phone: company.phone, city: company.city },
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
      const next: DirectoryCompany = {
        id: res.company.id,
        name: res.company.name,
        company_type: res.company.company_type,
        email: res.company.email,
        phone: res.company.phone,
        city: res.company.city,
      };
      setCompany(next);
      setName(next.name);
      setCompanyType(next.company_type);
      setEmail(next.email ?? "");
      setPhone(next.phone ?? "");
      setCity(next.city ?? "");
      setMessage("Company saved.");
    });
  }

  function saveContact() {
    if (!selectedContact) return;
    start(async () => {
      const res = await updateContactAction({
        id: selectedContact.id,
        expected: { full_name: selectedContact.full_name, email: selectedContact.email, phone: selectedContact.phone, job_title: selectedContact.job_title },
        full_name: contactName.trim(),
        email: contactEmail,
        phone: contactPhone,
        job_title: contactTitle,
      });
      if (!res.ok) {
        setMessage("message" in res && res.message ? res.message : res.error);
        return;
      }
      const next: DirectoryContact = {
        id: res.contact.id,
        company_id: res.contact.company_id,
        full_name: res.contact.full_name,
        email: res.contact.email,
        phone: res.contact.phone,
        job_title: res.contact.job_title,
        is_primary: res.contact.is_primary,
      };
      setContacts((list) => list.map((c) => (c.id === next.id ? next : c)));
      selectContact(next);
      setMessage("Contact saved.");
    });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
      {message ? (
        <p
          className="border-border bg-muted/40 col-span-full border px-3 py-2 text-sm"
          role="status"
        >
          {message}
        </p>
      ) : null}

      <Card dense data-testid="company-edit-panel">
        <CardHeader>
          <div className="min-w-0">
            <CardTitle>Company</CardTitle>
            <p className="text-muted-foreground mt-0.5 text-xs">
              Fix a name typo or update details.
            </p>
          </div>
          <DirectoryEntryMenu
            kind="company"
            id={company.id}
            name={company.name}
            canDelete={canDelete}
            redirectTo="/directory"
          />
        </CardHeader>
        {canEdit ? (
          <form
            id={formId}
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              saveCompany();
            }}
          >
            <div className={formFieldClass}>
              <Label htmlFor={`${formId}-name`}>Name</Label>
              <Input
                id={`${formId}-name`}
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={pending}
                className="rounded-none"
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
              <Button type="submit" disabled={pending || !name.trim() || !companyDirty}>
                {pending ? "Saving…" : "Save"}
              </Button>
            </CardFooter>
          </form>
        ) : (
          <dl className="grid gap-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Email</dt>
              <dd>{company.email ?? "—"}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Phone</dt>
              <dd>{company.phone ?? "—"}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">City</dt>
              <dd>{company.city ?? "—"}</dd>
            </div>
          </dl>
        )}
      </Card>

      <section
        data-testid="company-contacts"
        className={cn(floatSurfaceClass, densePadClass, "flex min-w-0 flex-col")}
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <h2 className="font-heading text-foreground text-base font-semibold">
              Contacts
            </h2>
            <p className="text-muted-foreground text-xs">
              {contacts.length} {contacts.length === 1 ? "person" : "people"}
            </p>
          </div>
          {canCreate ? (
            <AddContactButton
              companyId={company.id}
              onCreated={(contact) => {
                const row: DirectoryContact = {
                  id: contact.id,
                  company_id: contact.company_id,
                  full_name: contact.full_name,
                  email: contact.email,
                  phone: contact.phone,
                  job_title: contact.job_title,
                  is_primary: contact.is_primary,
                };
                setContacts((list) => [row, ...list.filter((c) => c.id !== row.id)]);
                selectContact(row);
              }}
            />
          ) : null}
        </div>

        <ul>
          {contacts.length === 0 ? (
            <li className={dataListEmptyClass}>No contacts yet.</li>
          ) : (
            contacts.map((c) => {
              const isSelected = c.id === selectedContactId;
              return (
                <li
                  key={c.id}
                  data-testid="directory-contact-row"
                  data-contact-id={c.id}
                  className={cn(
                    dataListRowClass,
                    "flex cursor-pointer items-start justify-between gap-3",
                    isSelected && "bg-muted/70"
                  )}
                  onClick={(e) => {
                    if (
                      (e.target as HTMLElement).closest(
                        "a,button,input,[data-row-action]"
                      )
                    )
                      return;
                    selectContact(c);
                  }}
                >
                  <div className="min-w-0">
                    <div className="font-medium">
                      {c.full_name}
                      {c.is_primary ? " · Primary" : ""}
                    </div>
                    <div className="text-muted-foreground truncate text-xs">
                      {[c.job_title, c.email, c.phone].filter(Boolean).join(" · ") ||
                        "—"}
                    </div>
                  </div>
                  <span data-row-action>
                    <DirectoryEntryMenu
                      kind="contact"
                      id={c.id}
                      name={c.full_name}
                      canDelete={canDelete}
                      onDeleted={() => {
                        setContacts((list) => {
                          const next = list.filter((x) => x.id !== c.id);
                          const pick = next[0] ?? null;
                          if (pick) selectContact(pick);
                          else {
                            setSelectedContactId(null);
                            setContactName("");
                            setContactEmail("");
                            setContactPhone("");
                            setContactTitle("");
                          }
                          return next;
                        });
                      }}
                    />
                  </span>
                </li>
              );
            })
          )}
        </ul>

        {selectedContact && canEdit ? (
          <form
            id={contactFormId}
            className="border-border mt-4 flex flex-col gap-4 border-t pt-4"
            data-testid="contact-edit-form"
            onSubmit={(e) => {
              e.preventDefault();
              saveContact();
            }}
          >
            <div className={formFieldClass}>
              <Label htmlFor={`${contactFormId}-name`}>Name</Label>
              <Input
                id={`${contactFormId}-name`}
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                disabled={pending}
                className="rounded-none"
              />
            </div>
            <div className={formFieldClass}>
              <Label htmlFor={`${contactFormId}-title`}>Job title</Label>
              <Input
                id={`${contactFormId}-title`}
                value={contactTitle}
                onChange={(e) => setContactTitle(e.target.value)}
                disabled={pending}
                className="rounded-none"
              />
            </div>
            <div className={formFieldClass}>
              <Label htmlFor={`${contactFormId}-email`}>Email</Label>
              <Input
                id={`${contactFormId}-email`}
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                disabled={pending}
                className="rounded-none"
              />
            </div>
            <div className={formFieldClass}>
              <Label htmlFor={`${contactFormId}-phone`}>Phone</Label>
              <Input
                id={`${contactFormId}-phone`}
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                disabled={pending}
                className="rounded-none"
              />
            </div>
            <CardFooter>
              <Button
                type="submit"
                disabled={pending || !contactName.trim() || !contactDirty}
              >
                {pending ? "Saving…" : "Save contact"}
              </Button>
            </CardFooter>
          </form>
        ) : null}
      </section>
    </div>
  );
}
