import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { formatMoney } from "@/lib/format";
import { requireSession } from "@/modules/auth/actions";
import { listApprovalsAction } from "@/modules/procurement/actions";
import { ApprovalActions } from "@/modules/procurement/approval-actions";

export default async function ApprovalsPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "procurement.approve", "/procurement");
  const data = await listApprovalsAction();

  return (
    <PageShell>
      <PageHeader
        title="Approvals"
        description="Amount limits + 48h escalation to Admin."
      />
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Rules</h2>
        <ul className="text-muted-foreground space-y-1 text-sm">
          {data.rules.map((r) => (
            <li key={r.id}>
              {r.name}: {formatMoney(r.min_amount_base)}–
              {r.max_amount_base == null
                ? "∞"
                : formatMoney(r.max_amount_base)}{" "}
              → {r.approver_role} (escalate {r.escalate_after_hours}h)
            </li>
          ))}
        </ul>
      </section>
      <ApprovalActions
        approvals={data.approvals}
        role={session.role_name}
      />
    </PageShell>
  );
}
