import { createHash, randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";

export type OfflineDraft = {
  id: string;
  org_id: string;
  project_id: string;
  kind: string;
  payload: Record<string, unknown>;
  created_at: string;
  synced: boolean;
};

export type ComplianceDoc = {
  id: string;
  org_id: string;
  company_id: string;
  company_name: string;
  doc_type: string;
  expiry_date: string;
  status: "valid" | "expiring" | "expired";
};

export type SafetyIncident = {
  id: string;
  org_id: string;
  project_id: string;
  title: string;
  severity: "low" | "medium" | "high" | "critical";
  status: "open" | "investigating" | "closed";
  reported_at: string;
};

export type PaymentApplication = {
  id: string;
  org_id: string;
  project_id: string;
  number: string;
  period: string;
  amount_base: number;
  retention_base: number;
  status: "draft" | "submitted" | "certified" | "paid";
};

export type ExchangeRate = {
  id: string;
  base: "TTD";
  quote: string;
  rate: number;
  as_of: string;
  source: string;
};

export type ApiKey = {
  id: string;
  org_id: string;
  name: string;
  prefix: string;
  hash: string;
  scopes: string[];
  created_at: string;
  revoked_at: string | null;
};

export type Webhook = {
  id: string;
  org_id: string;
  url: string;
  events: string[];
  secret: string;
  enabled: boolean;
};

export type WebhookDelivery = {
  id: string;
  webhook_id: string;
  event_key: string;
  status: "pending" | "delivered" | "failed";
  attempted_at: string;
};

export type CalendarSync = {
  provider: "outlook" | "google";
  connected: boolean;
  last_sync_at: string | null;
};

export type AccountingLink = {
  provider: "quickbooks" | "xero" | "sage" | "none";
  connected: boolean;
  last_push_at: string | null;
};

export type ImportJob = {
  id: string;
  kind: "excel" | "msp_xml";
  filename: string;
  status: "queued" | "parsed" | "applied" | "failed";
  summary: string;
  created_at: string;
};

export type CustomReportDef = {
  id: string;
  org_id: string;
  name: string;
  data_source: string;
  columns: string[];
  filters: string;
  chart: string;
};

const drafts: OfflineDraft[] = [];
const compliance: ComplianceDoc[] = [
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    company_id: "demo-sub-1",
    company_name: "Caribbean Steel Works",
    doc_type: "public_liability_insurance",
    expiry_date: "2026-12-31",
    status: "valid",
  },
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    company_id: "demo-sub-1",
    company_name: "Caribbean Steel Works",
    doc_type: "work_permit",
    expiry_date: "2026-04-15",
    status: "expiring",
  },
];
const incidents: SafetyIncident[] = [];
const payApps: PaymentApplication[] = [];
const rates: ExchangeRate[] = [
  {
    id: randomUUID(),
    base: "TTD",
    quote: "USD",
    rate: 6.8,
    as_of: new Date().toISOString(),
    source: "local_stub",
  },
  {
    id: randomUUID(),
    base: "TTD",
    quote: "EUR",
    rate: 7.4,
    as_of: new Date().toISOString(),
    source: "local_stub",
  },
];
const apiKeys: ApiKey[] = [];
const webhooks: Webhook[] = [];
const deliveries: WebhookDelivery[] = [];
let calendar: CalendarSync = {
  provider: "outlook",
  connected: false,
  last_sync_at: null,
};
let accounting: AccountingLink = {
  provider: "none",
  connected: false,
  last_push_at: null,
};
const imports: ImportJob[] = [];
const customReports: CustomReportDef[] = [];
let payN = 1;

export function listOfflineDrafts(projectId?: string) {
  return drafts.filter((d) => !projectId || d.project_id === projectId);
}
export function saveOfflineDraft(input: Omit<OfflineDraft, "id" | "created_at" | "synced">) {
  const row: OfflineDraft = {
    ...input,
    id: randomUUID(),
    created_at: new Date().toISOString(),
    synced: false,
  };
  drafts.push(row);
  return row;
}
export function syncOfflineDrafts() {
  for (const d of drafts) d.synced = true;
  return drafts.length;
}

export function listCompliance() {
  return compliance;
}
export function addCompliance(input: Omit<ComplianceDoc, "id" | "status">) {
  const expiry = new Date(input.expiry_date);
  const days = (expiry.getTime() - Date.now()) / 86_400_000;
  const status: ComplianceDoc["status"] =
    days < 0 ? "expired" : days < 60 ? "expiring" : "valid";
  const row: ComplianceDoc = { ...input, id: randomUUID(), status };
  compliance.push(row);
  return row;
}

export function listIncidents(projectId: string) {
  return incidents.filter((i) => i.project_id === projectId);
}
export function createIncident(input: {
  org_id: string;
  project_id: string;
  title: string;
  severity: SafetyIncident["severity"];
}) {
  const row: SafetyIncident = {
    id: randomUUID(),
    status: "open",
    reported_at: new Date().toISOString(),
    ...input,
  };
  incidents.push(row);
  return row;
}

export function listPayApps(projectId: string) {
  return payApps.filter((p) => p.project_id === projectId);
}
export function createPayApp(input: {
  org_id: string;
  project_id: string;
  period: string;
  amount_base: number;
  retention_pct?: number;
}) {
  const retention = Math.round(input.amount_base * (input.retention_pct ?? 0.1) * 100) / 100;
  const row: PaymentApplication = {
    id: randomUUID(),
    number: `PA-${String(payN++).padStart(3, "0")}`,
    status: "draft",
    retention_base: retention,
    org_id: input.org_id,
    project_id: input.project_id,
    period: input.period,
    amount_base: input.amount_base,
  };
  payApps.push(row);
  return row;
}
export function submitPayApp(id: string) {
  const p = payApps.find((x) => x.id === id);
  if (!p) return null;
  p.status = "submitted";
  return p;
}

export function listRates() {
  return rates;
}
export function refreshRates() {
  const now = new Date().toISOString();
  for (const r of rates) {
    r.as_of = now;
    r.source = "stub_feed";
    if (r.quote === "USD") r.rate = 6.8;
  }
  return rates;
}

export function listApiKeys() {
  return apiKeys.map(({ hash, ...rest }) => {
    void hash;
    return rest;
  });
}
export function createApiKey(input: { org_id: string; name: string; scopes: string[] }) {
  const secret = `pmtu_${randomUUID().replace(/-/g, "")}`;
  const prefix = secret.slice(0, 12);
  const hash = createHash("sha256").update(secret).digest("hex");
  const row: ApiKey = {
    id: randomUUID(),
    org_id: input.org_id,
    name: input.name,
    prefix,
    hash,
    scopes: input.scopes,
    created_at: new Date().toISOString(),
    revoked_at: null,
  };
  apiKeys.push(row);
  return { key: row, secret };
}
export function verifyApiKey(secret: string) {
  const hash = createHash("sha256").update(secret).digest("hex");
  return apiKeys.find((k) => k.hash === hash && !k.revoked_at) ?? null;
}

export function listWebhooks() {
  return webhooks;
}
export function createWebhook(input: {
  org_id: string;
  url: string;
  events: string[];
}) {
  const row: Webhook = {
    id: randomUUID(),
    secret: `whsec_${randomUUID().replace(/-/g, "").slice(0, 24)}`,
    enabled: true,
    ...input,
  };
  webhooks.push(row);
  return row;
}
export function deliverWebhook(webhookId: string, event_key: string) {
  const wh = webhooks.find((w) => w.id === webhookId);
  if (!wh || !wh.enabled) return null;
  const d: WebhookDelivery = {
    id: randomUUID(),
    webhook_id: webhookId,
    event_key,
    status: "delivered",
    attempted_at: new Date().toISOString(),
  };
  deliveries.unshift(d);
  return d;
}
export function listDeliveries() {
  return deliveries;
}

export function getCalendarSync() {
  return calendar;
}
export function connectCalendar(provider: "outlook" | "google") {
  calendar = {
    provider,
    connected: true,
    last_sync_at: new Date().toISOString(),
  };
  return calendar;
}

export function getAccounting() {
  return accounting;
}
export function connectAccounting(provider: "quickbooks" | "xero" | "sage") {
  accounting = {
    provider,
    connected: true,
    last_push_at: new Date().toISOString(),
  };
  return accounting;
}

export function listImports() {
  return imports;
}
export function queueImport(input: {
  kind: "excel" | "msp_xml";
  filename: string;
}) {
  const row: ImportJob = {
    id: randomUUID(),
    status: "parsed",
    summary:
      input.kind === "excel"
        ? "Parsed 12 tasks, 3 milestones (stub)"
        : "Parsed MS Project XML WBS (stub)",
    created_at: new Date().toISOString(),
    ...input,
  };
  imports.unshift(row);
  return row;
}
export function applyImport(id: string) {
  const job = imports.find((i) => i.id === id);
  if (!job) return null;
  job.status = "applied";
  job.summary += " · applied to CHAG-01";
  return job;
}

export function listCustomReports() {
  return customReports;
}
export function saveCustomReport(input: Omit<CustomReportDef, "id">) {
  const row: CustomReportDef = { ...input, id: randomUUID() };
  customReports.push(row);
  return row;
}

export function scaleBundle(projectId = DEMO_PROJECT_ID) {
  return {
    drafts: listOfflineDrafts(projectId),
    compliance: listCompliance(),
    incidents: listIncidents(projectId),
    payApps: listPayApps(projectId),
    rates: listRates(),
    apiKeys: listApiKeys(),
    webhooks: listWebhooks(),
    deliveries: listDeliveries(),
    calendar: getCalendarSync(),
    accounting: getAccounting(),
    imports: listImports(),
    customReports: listCustomReports(),
  };
}
