import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { requireSession } from "@/modules/auth/actions";

export default async function ProcurementHomePage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "procurement.view");

  const links = [
    { href: "/procurement/suppliers", label: "Suppliers & scorecards" },
    { href: "/procurement/requests", label: "Purchase requests" },
    { href: "/procurement/orders", label: "Purchase orders" },
    { href: "/procurement/approvals", label: "Approvals" },
    { href: "/procurement/deliveries", label: "Deliveries" },
    { href: "/procurement/dashboard", label: "Procurement dashboard" },
  ];

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader
        title="Procurement"
        description="Suppliers, PRs, POs, deliveries and cost."
      />
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {links.map((l) => (
          <li key={l.href}>
            <Link
              href={l.href}
              className="hover:bg-muted/40 block rounded-lg border p-4 text-sm font-medium"
            >
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
