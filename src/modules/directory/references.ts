import "server-only";

import type { ProjectAclSession } from "@/lib/permissions/project-acl";
import { filterVisibleProjects } from "@/lib/permissions/project-acl";
import { listContacts } from "@/modules/directory/store";
import { listPOs } from "@/modules/procurement/store";
import { countSupplierComplianceDocs } from "@/modules/procurement/suppliers/store";
import { listProjects } from "@/modules/projects/store";
import { listCompliance } from "@/modules/scale/store";

export type DirectoryReference = { singular: string; plural: string; count: number };

/** Live records that point at a company; shown as a warning before a soft delete. */
export function companyReferences(
  companyId: string,
  session?: ProjectAclSession
): DirectoryReference[] {
  const clientProjects = session
    ? filterVisibleProjects(session, listProjects())
    : listProjects();
  const refs: DirectoryReference[] = [
    { singular: "contact", plural: "contacts", count: listContacts(companyId).length },
    {
      singular: "project (as client)",
      plural: "projects (as client)",
      count: clientProjects.filter((p) => p.client_company_id === companyId).length,
    },
    {
      singular: "purchase order",
      plural: "purchase orders",
      count: listPOs().filter((p) => p.supplier_id === companyId).length,
    },
    {
      singular: "supplier compliance doc",
      plural: "supplier compliance docs",
      count: countSupplierComplianceDocs(companyId),
    },
    {
      singular: "compliance tracker doc",
      plural: "compliance tracker docs",
      count: listCompliance().filter((c) => c.company_id === companyId).length,
    },
  ];
  return refs.filter((r) => r.count > 0);
}
