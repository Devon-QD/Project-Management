import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { verifyAuditLogChain } from "@/lib/audit/query";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { AuditChainCheck } from "@/modules/audit/chain-check";
import { requireSession } from "@/modules/auth/actions";

/** Always recompute: the check reads the chain as it is now. */
export const dynamic = "force-dynamic";

/**
 * Settings → Audit → Chain check (1.24.1). Read-only and admin-only
 * (`audit.manage`, which only Admin holds by default): lists every break in
 * the audit_log hash chain with its date, kind and explanation.
 */
export default async function AuditChainCheckPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "audit.manage", "/settings/audit");
  const chain = await verifyAuditLogChain({ listBreaks: true });

  return (
    <PageShell rhythm="loose" width="wide">
      <PageHeader
        title="Chain check"
        description="Recomputes the audit log's hash chain and lists every break by date. Read-only: nothing is rewritten."
        backHref="/settings/audit"
        crumbs={[
          { label: "Settings", href: "/settings" },
          { label: "Audit", href: "/settings/audit" },
          { label: "Chain check" },
        ]}
      />
      <AuditChainCheck chain={chain} />
    </PageShell>
  );
}
