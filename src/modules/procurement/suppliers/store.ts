import { randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";
import {
  createCompany,
  listCompanies,
  type Company,
} from "@/modules/directory/store";
import {
  markSeeded,
  persistentArray,
  persistentMap,
  skipDemoSeed,
} from "@/lib/persistence/state";

export type SupplierScorecard = {
  id: string;
  org_id: string;
  company_id: string;
  rating: number;
  on_time_pct: number;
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
    on_time_pct: 0,
    spend_base: 0,
    open_pos: 0,
    late_deliveries: 0,
    notes: null,
    computed_at: new Date(0).toISOString(),
  };
}

function scorecardFor(company: Company): SupplierScorecard {
  return scorecards.get(company.id) ?? emptyScorecard(company);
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
        rating: s.name.includes("Steel") ? 4.2 : 3.6,
        on_time_pct: s.name.includes("Steel") ? 92 : 78,
        spend_base: s.name.includes("Steel") ? 485_000 : 210_500,
        open_pos: s.name.includes("Steel") ? 2 : 1,
        late_deliveries: s.name.includes("Steel") ? 0 : 2,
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
  return listCompanies({ type: "supplier" }).map((c) => ({
    ...c,
    scorecard: scorecardFor(c),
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
  const row = scorecards.get(companyId);
  if (!row) return null;
  Object.assign(row, patch, { computed_at: new Date().toISOString() });
  return row;
}

/** Called by deliveries/POs later to refresh metrics. */
export function applySupplierMetrics(
  companyId: string,
  metrics: Partial<
    Pick<
      SupplierScorecard,
      "on_time_pct" | "spend_base" | "open_pos" | "late_deliveries"
    >
  >
) {
  ensureSupplierSeed();
  const row = scorecards.get(companyId);
  if (!row) return null;
  Object.assign(row, metrics, { computed_at: new Date().toISOString() });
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
  return row;
}
