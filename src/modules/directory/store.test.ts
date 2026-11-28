import { describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "@/lib/permissions";
import {
  companyDisplayName,
  createCompany,
  createContact,
  getCompany,
  getContact,
  listCompanies,
  listDeletedDirectory,
  listContacts,
  restoreCompany,
  restoreContact,
  searchDirectory,
  softDeleteCompany,
  softDeleteContact,
  updateCompany,
  updateContact,
} from "@/modules/directory/store";
import { listSuppliers } from "@/modules/procurement/suppliers/store";

describe("directory soft delete", () => {
  it("hides a deleted company from lists and search but keeps its name for references", () => {
    const co = createCompany({ org_id: DEMO_ORG_ID, name: "QA Soft Delete Co", company_type: "contractor" });
    const contact = createContact({ org_id: DEMO_ORG_ID, company_id: co.id, full_name: "QA Person Zed" });

    expect(softDeleteCompany(co.id, "user-1")?.deleted_by).toBe("user-1");
    expect(listCompanies().some((c) => c.id === co.id)).toBe(false);
    expect(getCompany(co.id)).toBeNull();
    expect(getCompany(co.id, { includeDeleted: true })?.name).toBe("QA Soft Delete Co");
    expect(companyDisplayName(co.id)).toBe("QA Soft Delete Co");
    expect(searchDirectory("QA Soft Delete").companies).toHaveLength(0);
    expect(searchDirectory("QA Person Zed").contacts).toHaveLength(0);
    expect(listDeletedDirectory(DEMO_ORG_ID).companies.map((c) => c.id)).toContain(co.id);

    expect(restoreCompany(co.id)?.deleted_at).toBeNull();
    expect(listCompanies().some((c) => c.id === co.id)).toBe(true);
    expect(searchDirectory("QA Person Zed").contacts.map((c) => c.id)).toContain(contact.id);
    expect(restoreCompany(co.id)).toBeNull();
  });

  it("soft deletes and restores a contact", () => {
    const co = createCompany({ org_id: DEMO_ORG_ID, name: "QA Contact Host", company_type: "client" });
    const contact = createContact({ org_id: DEMO_ORG_ID, company_id: co.id, full_name: "QA Contact One" });

    const version = contact.version;
    softDeleteContact(contact.id, null);
    expect(listContacts(co.id)).toHaveLength(0);
    expect(getContact(contact.id, { includeDeleted: true })?.version).toBe(version + 1);
    const deleted = listDeletedDirectory(DEMO_ORG_ID).contacts.find((c) => c.id === contact.id);
    expect(deleted?.company_name).toBe("QA Contact Host");
    expect(deleted?.company_deleted).toBe(false);

    restoreContact(contact.id);
    expect(listContacts(co.id).map((c) => c.id)).toEqual([contact.id]);
  });

  it("updates company name and contact name in place", () => {
    const co = createCompany({
      org_id: DEMO_ORG_ID,
      name: "QA Typo Co",
      company_type: "client",
    });
    const contact = createContact({
      org_id: DEMO_ORG_ID,
      company_id: co.id,
      full_name: "QA Contac",
    });
    const companyVersion = co.version;
    expect(updateCompany(co.id, { name: "QA Typo Co Ltd", city: "Port of Spain" })?.name).toBe(
      "QA Typo Co Ltd"
    );
    expect(getCompany(co.id)?.city).toBe("Port of Spain");
    expect(getCompany(co.id)?.version).toBe(companyVersion + 1);
    expect(updateContact(contact.id, { full_name: "QA Contact" })?.full_name).toBe("QA Contact");
    expect(getContact(contact.id)?.full_name).toBe("QA Contact");
    expect(updateCompany("missing", { name: "Nope" })).toBeNull();
    expect(updateContact("missing", { full_name: "Nope" })).toBeNull();
  });

  it("does not re-seed demo suppliers after every supplier is deleted", () => {
    const before = listSuppliers();
    expect(before.length).toBeGreaterThan(0);
    for (const s of before) softDeleteCompany(s.id, null);
    expect(listSuppliers()).toHaveLength(0);
    for (const s of before) restoreCompany(s.id);
    expect(listSuppliers()).toHaveLength(before.length);
  });
});
