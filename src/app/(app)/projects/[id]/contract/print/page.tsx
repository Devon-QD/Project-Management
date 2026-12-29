import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { notFound } from "next/navigation";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";

import { requireSession } from "@/modules/auth/actions";
import { ensureContractLibrary } from "@/modules/contracts/library";
import {
  certificateNetDue,
  getPrimaryContract,
  listCertificates,
  listClaims,
  listCompletionDates,
  listNotices,
  listProjectDeadlines,
  listSecurities,
} from "@/modules/contracts/store";
import { listChangeOrders } from "@/modules/field-control/store";
import { formatIsoDate, formatMoney } from "@/lib/format";
import { statusLabel } from "@/lib/status-label";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function ContractPrintPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "contracts.export");
  const { id } = await params;
  const project = await requireProjectOrNotFound(id);
  ensureContractLibrary();
  const contract = getPrimaryContract(id);
  if (!contract) notFound();

  const claims = listClaims(id, contract.id);
  const notices = listNotices(id, contract.id);
  const variations = listChangeOrders(id);
  const certs = listCertificates(id, contract.id);
  const securities = listSecurities(id, contract.id);
  const eot = listCompletionDates(contract.id);
  const deadlines = listProjectDeadlines(id);
  const ccy = contract.currency ?? "TTD";

  return (
    <main className="mx-auto max-w-4xl bg-white p-8 text-black print:p-0">
      <header className="mb-6 border-b pb-4">
        <p className="text-xs tracking-wide uppercase">EdgeProjects · Contract registers</p>
        <h1 className="text-2xl font-bold">{project.name}</h1>
        <p className="text-sm">
          {contract.reference} · our side {contract.our_side} · clause refs only, no FIDIC wording
        </p>
      </header>

      <Section title="Claims">
        <table className="w-full text-left text-xs">
          <thead>
            <tr>
              <th>No.</th>
              <th>Summary</th>
              <th>Aware</th>
              <th>Status</th>
              <th>Deadline</th>
            </tr>
          </thead>
          <tbody>
            {claims.map((c) => {
              const dl = deadlines.find((d) => d.source_id === c.id && d.status === "open");
              return (
                <tr key={c.id} className="border-t">
                  <td>{c.number}</td>
                  <td>{c.event_summary}</td>
                  <td>{formatIsoDate(c.aware_date)}</td>
                  <td>{statusLabel(c.status)}</td>
                  <td>{dl ? `${dl.rule_key} ${formatIsoDate(dl.due_date)}` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Section>

      <Section title="Notices">
        <table className="w-full text-left text-xs">
          <thead>
            <tr>
              <th>No.</th>
              <th>Subject</th>
              <th>Direction</th>
              <th>Date</th>
            </tr>
          </thead>
          <tbody>
            {notices.map((n) => (
              <tr key={n.id} className="border-t">
                <td>{n.number}</td>
                <td>{n.subject}</td>
                <td>{n.direction}</td>
                <td>{formatIsoDate(n.issued_at ?? n.received_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Variations">
        <table className="w-full text-left text-xs">
          <thead>
            <tr>
              <th>No.</th>
              <th>Title</th>
              <th>Amount</th>
              <th>Days</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {variations.map((v) => (
              <tr key={v.id} className="border-t">
                <td>{v.number}</td>
                <td>{v.title}</td>
                <td>{formatMoney(v.amount_base, ccy)}</td>
                <td>{v.schedule_impact_days}</td>
                <td>{statusLabel(v.status)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Payment certificates">
        <table className="w-full text-left text-xs">
          <thead>
            <tr>
              <th>No.</th>
              <th>Kind</th>
              <th>Net</th>
              <th>Pay due</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {certs.map((c) => (
              <tr key={c.id} className="border-t">
                <td>{c.number}</td>
                <td>{c.kind}</td>
                <td>{formatMoney(certificateNetDue(c), c.currency)}</td>
                <td>{formatIsoDate(c.pay_due_at)}</td>
                <td>{statusLabel(c.status)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Securities">
        <table className="w-full text-left text-xs">
          <thead>
            <tr>
              <th>Kind</th>
              <th>Issuer</th>
              <th>Amount</th>
              <th>Expires</th>
            </tr>
          </thead>
          <tbody>
            {securities.map((s) => (
              <tr key={s.id} className="border-t">
                <td>{s.kind}</td>
                <td>{s.issuer_name}</td>
                <td>{formatMoney(s.amount, s.currency)}</td>
                <td>{formatIsoDate(s.expires_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="EOT history">
        <table className="w-full text-left text-xs">
          <thead>
            <tr>
              <th>No.</th>
              <th>Days</th>
              <th>New completion</th>
            </tr>
          </thead>
          <tbody>
            {eot.map((e) => (
              <tr key={e.id} className="border-t">
                <td>{e.number}</td>
                <td>{e.days_granted}</td>
                <td>{formatIsoDate(e.new_completion_date)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-6">
      <h2 className="mb-2 text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}
