import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { PageHeader } from "@/components/page-header";
import { listAuditLogs, listAuthEvents, verifyAuditChain } from "@/lib/audit/store";
import { requireSession } from "@/modules/auth/actions";

export default async function AdminAuditPage() {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "audit.view", "/settings");

  const logs = listAuditLogs(session.org_id, 100);
  const events = listAuthEvents(100);
  const chain = verifyAuditChain(session.org_id);

  return (
    <div className="flex flex-col gap-8 p-6">
      <PageHeader
        title="Audit"
        description="Append-only activity and auth events with hash-chain integrity."
      />

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Chain status</h2>
        <p className="text-muted-foreground text-sm">
          {chain.ok
            ? `Verified · ${chain.checked} audit rows`
            : `Broken chain · checked ${chain.checked}`}
        </p>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Activity log</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b">
                <th className="py-2 pr-3">When</th>
                <th className="py-2 pr-3">Actor</th>
                <th className="py-2 pr-3">Action</th>
                <th className="py-2 pr-3">Entity</th>
                <th className="py-2 pr-3">IP</th>
              </tr>
            </thead>
            <tbody>
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-muted-foreground py-4">
                    No audit rows yet — actions will appear here.
                  </td>
                </tr>
              ) : (
                logs.map((row) => (
                  <tr key={row.id} className="border-b align-top">
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {new Date(row.occurred_at).toLocaleString("en-TT", {
                        timeZone: "America/Port_of_Spain",
                      })}
                    </td>
                    <td className="py-2 pr-3">
                      {row.actor_name ?? "—"}
                      <div className="text-muted-foreground text-xs">
                        {row.actor_role}
                      </div>
                    </td>
                    <td className="py-2 pr-3 font-mono text-xs">{row.action}</td>
                    <td className="py-2 pr-3">
                      {row.entity_type}
                      {row.entity_label ? ` · ${row.entity_label}` : ""}
                    </td>
                    <td className="py-2 pr-3">{row.ip ?? "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Auth events</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b">
                <th className="py-2 pr-3">When</th>
                <th className="py-2 pr-3">Type</th>
                <th className="py-2 pr-3">Email</th>
                <th className="py-2 pr-3">Suspicious</th>
                <th className="py-2 pr-3">Reason</th>
              </tr>
            </thead>
            <tbody>
              {events.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-muted-foreground py-4">
                    No auth events yet.
                  </td>
                </tr>
              ) : (
                events.map((row) => (
                  <tr key={row.id} className="border-b">
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {new Date(row.occurred_at).toLocaleString("en-TT", {
                        timeZone: "America/Port_of_Spain",
                      })}
                    </td>
                    <td className="py-2 pr-3 font-mono text-xs">{row.event_type}</td>
                    <td className="py-2 pr-3">{row.email_attempted ?? "—"}</td>
                    <td className="py-2 pr-3">{row.suspicious ? "Yes" : "No"}</td>
                    <td className="py-2 pr-3">
                      {row.suspicious_reason ?? row.failure_reason ?? "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
