import { randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";
import {
  createCompany,
  listCompanies,
  type Company,
} from "@/modules/directory/store";
import { deliveryWasLate, listDeliveries, listPOs } from "@/modules/procurement/store";
import {
  markSeeded,
  persistentArray,
  persistentMap,
  skipDemoSeed, touch } from "@/lib/persistence/state";

export type SupplierScorecard = {
  id: string;
  org_id: string;
  company_id: string;
  /** 0 = nobody has rated them yet. */
  rating: number;
  /** null until a delivery has arrived or run late. */
  on_time_pct: number | null;
  spend_base: number;
  open_pos: number;
  late_deliveries: number;
  notes: string | null;
  computed_at: string;
};

export type ComplianceDoc = {
  id: string;
  org_id: string;
  company_id: string;
  doc_type: string;
  title: string;
  expiry_date: string | null;
  status: "valid" | "expiring" | "expired" | "missing";
};

const scorecards = persistentMap<SupplierScorecard>(
  "supplier_scorecards",
  () => new Map(),
  (r) => r.company_id
);
const compliance: ComplianceDoc[] = persistentArray<ComplianceDoc>("supplier_compliance_docs", () => []);

export function countSupplierComplianceDocs(companyId: string) {
  return compliance.filter((c) => c.company_id === companyId).length;
}

function emptyScorecard(company: Company): SupplierScorecard {
  return {
    id: company.id,
    org_id: company.org_id,
    company_id: company.id,
    rating: 0,
    on_time_pct: null,
    spend_base: 0,
    open_pos: 0,
    late_deliveries: 0,
    notes: null,
    computed_at: new Date(0).toISOString(),
  };
}

/** Everything but the rating is worked out from this supplier's own orders. */
function scorecardFor(company: Company, facts = supplierFacts()): SupplierScorecard {
  const f = facts.get(company.id);
  return {
    ...(scorecards.get(company.id) ?? emptyScorecard(company)),
    on_time_pct: f && f.due > 0 ? Math.round(((f.due - f.late) / f.due) * 100) : null,
    spend_base: f?.ordered ?? 0,
    open_pos: f?.open ?? 0,
    late_deliveries: f?.late ?? 0,
  };
}

function supplierFacts() {
  const out = new Map<string, { ordered: number; open: number; due: number; late: number }>();
  const supplierOf = new Map<string, string>();
  const of = (id: string) => {
    let row = out.get(id);
    if (!row) out.set(id, (row = { ordered: 0, open: 0, due: 0, late: 0 }));
    return row;
  };
  for (const po of listPOs()) {
    supplierOf.set(po.id, po.supplier_id);
    if (!["approved", "sent", "partially_received", "received"].includes(po.status)) continue;
    const row = of(po.supplier_id);
    row.ordered += po.total_base;
    if (po.status !== "received") row.open += 1;
  }
  for (const d of listDeliveries()) {
    const supplier = supplierOf.get(d.po_id);
    if (!supplier) continue;
    const late = deliveryWasLate(d);
    if (d.received_date == null && !late) continue;
    const row = of(supplier);
    row.due += 1;
    if (late) row.late += 1;
  }
  return out;
}

function ensureSupplierSeed() {
  if (skipDemoSeed("demo.suppliers")) return;
  // Include soft-deleted suppliers so deleting every supplier doesn't re-seed the demo ones.
  const suppliers = listCompanies({ type: "supplier", includeDeleted: true });
  if (suppliers.length === 0) {
    createCompany({
      org_id: DEMO_ORG_ID,
      name: "Caribbean Steel Supplies Ltd",
      company_type: "supplier",
      email: "orders@caribsteel.tt",
      phone: "+1-868-555-0300",
      city: "Port of Spain",
    });
    createCompany({
      org_id: DEMO_ORG_ID,
      name: "Gulf Aggregates TT",
      company_type: "supplier",
      email: "sales@gulfagg.tt",
      city: "Point Lisas",
    });
  }
  for (const s of listCompanies({ type: "supplier" })) {
    if (!scorecards.has(s.id)) {
      scorecards.set(s.id, {
        id: randomUUID(),
        org_id: DEMO_ORG_ID,
        company_id: s.id,
        rating: 0,
        on_time_pct: null,
        spend_base: 0,
        open_pos: 0,
        late_deliveries: 0,
        notes: null,
        computed_at: new Date().toISOString(),
      });
    }
    if (!compliance.some((c) => c.company_id === s.id)) {
      compliance.push({
        id: randomUUID(),
        org_id: DEMO_ORG_ID,
        company_id: s.id,
        doc_type: "insurance",
        title: "Public liability insurance",
        expiry_date: "2026-12-31",
        status: "valid",
      });
      compliance.push({
        id: randomUUID(),
        org_id: DEMO_ORG_ID,
        company_id: s.id,
        doc_type: "vat",
        title: "VAT registration",
        expiry_date: null,
        status: "valid",
      });
    }
  }
  markSeeded("demo.suppliers");
}

export function listSuppliers(): (Company & { scorecard: SupplierScorecard })[] {
  ensureSupplierSeed();
  const facts = supplierFacts();
  return listCompanies({ type: "supplier" }).map((c) => ({
    ...c,
    scorecard: scorecardFor(c, facts),
  }));
}

export function getSupplier(id: string) {
  ensureSupplierSeed();
  const company = listCompanies({ type: "supplier" }).find((c) => c.id === id);
  if (!company) return null;
  return {
    company,
    scorecard: scorecardFor(company),
    compliance: compliance.filter((c) => c.company_id === id),
  };
}

export function updateScorecard(
  companyId: string,
  patch: Partial<Pick<SupplierScorecard, "rating" | "notes">>
) {
  ensureSupplierSeed();
  const company = listCompanies({ type: "supplier" }).find((c) => c.id === companyId);
  if (!company) return null;
  const row = scorecards.get(companyId) ?? { ...emptyScorecard(company), id: randomUUID() };
  scorecards.set(companyId, row);
  Object.assign(row, patch, { computed_at: new Date().toISOString() });
  touch("supplier_scorecards");
  return row;
}

export function addComplianceDoc(input: Omit<ComplianceDoc, "id" | "org_id"> & { org_id?: string }) {
  const row: ComplianceDoc = {
    id: randomUUID(),
    org_id: input.org_id ?? DEMO_ORG_ID,
    company_id: input.company_id,
    doc_type: input.doc_type,
    title: input.title,
    expiry_date: input.expiry_date,
    status: input.status,
  };
  compliance.push(row);
  touch("supplier_compliance_docs");
  return row;
}
