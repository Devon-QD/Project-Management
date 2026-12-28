import { createHash, randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { nextSequence, persistentArray, persistentRecord, touch } from "@/lib/persistence/state";
import type { ImportKind, ParsedImport } from "@/modules/scale/import-parse";

export type OfflineDraft = {
  id: string;
  org_id: string;
  project_id: string;
  kind: string;
  /** Legacy shape; new rows also keep `{ body }` here. */
  payload: Record<string, unknown>;
  body: string | null;
  created_by: string | null;
  created_at: string;
  synced: boolean;
  synced_at: string | null;
  /** daily_logs.id created when the draft was synced. */
  synced_entity_id: string | null;
  sync_error: string | null;
};

export const OFFLINE_DRAFT_KINDS = ["daily_log"] as const;

export type ComplianceDoc = {
  id: string;
  org_id: string;
  /** companies.id; null for legacy rows whose company could not be matched. */
  company_id: string | null;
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
  contract_id?: string | null;
  statement_kind?: "interim" | "advance" | "completion" | "final" | null;
  period_end?: string | null;
  submitted_at?: string | null;
  received_at?: string | null;
  currency?: string | null;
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
  attempts?: number;
  last_error?: string | null;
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
  org_id: string | null;
  project_id: string | null;
  kind: ImportKind;
  filename: string;
  file_id: string | null;
  status: "queued" | "parsed" | "applied" | "failed";
  summary: string;
  created_at: string;
  applied_at: string | null;
  created_count: number | null;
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

const drafts: OfflineDraft[] = persistentArray<OfflineDraft>("offline_drafts", () => []);
const compliance: ComplianceDoc[] = persistentArray<ComplianceDoc>("company_compliance_docs", () => [
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    company_id: null,
    company_name: "Caribbean Steel Works",
    doc_type: "public_liability_insurance",
    expiry_date: "2026-12-31",
    status: "valid",
  },
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    company_id: null,
    company_name: "Caribbean Steel Works",
    doc_type: "work_permit",
    expiry_date: "2026-04-15",
    status: "expiring",
  },
]);
const incidents: SafetyIncident[] = persistentArray<SafetyIncident>("safety_incidents", () => []);
const payApps: PaymentApplication[] = persistentArray<PaymentApplication>("payment_applications", () => []);
const rates: ExchangeRate[] = persistentArray<ExchangeRate>("exchange_rates", () => [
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
]);
const apiKeys: ApiKey[] = persistentArray<ApiKey>("api_keys", () => []);
const webhooks: Webhook[] = persistentArray<Webhook>("webhooks", () => []);
const deliveries: WebhookDelivery[] = persistentArray<WebhookDelivery>("webhook_deliveries", () => []);
const calendar: CalendarSync = persistentRecord<CalendarSync>("calendar_sync", () => ({
  provider: "outlook",
  connected: false,
  last_sync_at: null,
}));
const accounting: AccountingLink = persistentRecord<AccountingLink>("accounting_link", () => ({
  provider: "none",
  connected: false,
  last_push_at: null,
}));
const imports: ImportJob[] = persistentArray<ImportJob>("import_jobs", () => []);
const customReports: CustomReportDef[] = persistentArray<CustomReportDef>("custom_report_defs", () => []);

function draftBody(d: OfflineDraft): string {
  return (d.body ?? (typeof d.payload?.body === "string" ? d.payload.body : "")).trim();
}

export function listOfflineDrafts(projectId?: string) {
  return drafts
    .filter((d) => !projectId || d.project_id === projectId)
    .map((d) => ({
      ...d,
      body: draftBody(d),
      synced_at: d.synced_at ?? null,
      synced_entity_id: d.synced_entity_id ?? null,
      sync_error: d.sync_error ?? null,
    }));
}
export function saveOfflineDraft(input: {
  org_id: string;
  project_id: string;
  kind: (typeof OFFLINE_DRAFT_KINDS)[number];
  body: string;
  created_by: string;
}) {
  const row: OfflineDraft = {
    ...input,
    payload: { body: input.body },
    id: randomUUID(),
    created_at: new Date().toISOString(),
    synced: false,
    synced_at: null,
    synced_entity_id: null,
    sync_error: null,
  };
  drafts.push(row);
  touch("offline_drafts");
  return row;
}

/**
 * Turns pending drafts of one project into real records. Drafts without a
 * synced_entity_id (including legacy rows only flagged `synced`) are retried.
 */
export function syncOfflineDrafts(
  orgId: string,
  projectId: string,
  create: (d: { body: string; log_date: string; created_by: string }) => string
) {
  let created = 0;
  let failed = 0;
  for (const d of drafts) {
    if (d.org_id !== orgId || d.project_id !== projectId || d.synced_entity_id) continue;
    const body = draftBody(d);
    if (d.kind !== "daily_log" || !body) {
      d.sync_error = d.kind !== "daily_log" ? `Unsupported draft kind "${d.kind}".` : "Empty draft.";
      d.synced = false;
      failed += 1;
      continue;
    }
    d.synced_entity_id = create({
      body,
      log_date: d.created_at.slice(0, 10),
      created_by: d.created_by ?? "offline draft",
    });
    d.body = body;
    d.synced = true;
    d.synced_at = new Date().toISOString();
    d.sync_error = null;
    created += 1;
  }
  touch("offline_drafts");
  return { created, failed };
}

export function listCompliance(orgId?: string) {
  return compliance.filter((c) => !orgId || c.org_id === orgId);
}
export function addCompliance(input: Omit<ComplianceDoc, "id" | "status">) {
  const expiry = new Date(input.expiry_date);
  const days = (expiry.getTime() - Date.now()) / 86_400_000;
  const status: ComplianceDoc["status"] =
    days < 0 ? "expired" : days < 60 ? "expiring" : "valid";
  const row: ComplianceDoc = { ...input, id: randomUUID(), status };
  compliance.push(row);
  touch("company_compliance_docs");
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
  touch("safety_incidents");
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
  contract_id?: string | null;
  statement_kind?: PaymentApplication["statement_kind"];
  period_end?: string | null;
  currency?: string | null;
  numberPrefix?: string;
}) {
  const retention = Math.round(input.amount_base * (input.retention_pct ?? 0.1) * 100) / 100;
  const row: PaymentApplication = {
    id: randomUUID(),
    number: `${input.numberPrefix ?? (input.contract_id ? "STM" : "PA")}-${String(nextSequence("scale.pay-app")).padStart(3, "0")}`,
    status: "draft",
    retention_base: retention,
    org_id: input.org_id,
    project_id: input.project_id,
    period: input.period,
    amount_base: input.amount_base,
    contract_id: input.contract_id ?? null,
    statement_kind: input.statement_kind ?? (input.contract_id ? "interim" : null),
    period_end: input.period_end ?? null,
    submitted_at: null,
    received_at: null,
    currency: input.currency ?? "TTD",
  };
  payApps.push(row);
  touch("payment_applications");
  return row;
}
export function getPayApp(id: string) {
  return payApps.find((x) => x.id === id) ?? null;
}
export function submitPayApp(id: string, submittedAt?: string) {
  const p = payApps.find((x) => x.id === id);
  if (!p) return null;
  p.status = "submitted";
  p.submitted_at = submittedAt ?? new Date().toISOString().slice(0, 10);
  p.received_at = p.received_at ?? p.submitted_at;
  touch("payment_applications");
  return p;
}
export function markPayAppCertified(id: string) {
  const p = payApps.find((x) => x.id === id);
  if (!p) return null;
  p.status = "certified";
  touch("payment_applications");
  return p;
}
export function markPayAppPaid(id: string) {
  const p = payApps.find((x) => x.id === id);
  if (!p) return null;
  p.status = "paid";
  touch("payment_applications");
  return p;
}

export function listRates() {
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
  touch("api_keys");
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
  touch("webhooks");
  return row;
}
export async function deliverWebhook(webhookId: string, event_key: string) {
  const { createHmac } = await import("node:crypto");
  const wh = webhooks.find((w) => w.id === webhookId);
  if (!wh || !wh.enabled) return null;
  const body = JSON.stringify({
    event_key,
    delivered_at: new Date().toISOString(),
  });
  const sig = createHmac("sha256", wh.secret).update(body).digest("hex");
  let status: WebhookDelivery["status"] = "failed";
  let last_error: string | null = null;
  let attempts = 0;
  for (let i = 1; i <= 3; i++) {
    attempts = i;
    try {
      const res = await fetch(wh.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-pm-tu-signature": `sha256=${sig}`,
        },
        body,
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        status = "delivered";
        last_error = null;
        break;
      }
      last_error = `HTTP ${res.status}`;
    } catch (err) {
      last_error = err instanceof Error ? err.message : "fetch_failed";
    }
  }
  const d: WebhookDelivery = {
    id: randomUUID(),
    webhook_id: webhookId,
    event_key,
    status,
    attempted_at: new Date().toISOString(),
    attempts,
    last_error,
  };
  deliveries.unshift(d);
  touch("webhook_deliveries");
  return d;
}
export function listDeliveries() {
  return deliveries;
}

/** Legacy global flag; superseded by integration_connections (per org). */
export function getCalendarSync() {
  return calendar;
}

/** Legacy global flag; superseded by integration_connections (per org). */
export function getAccounting() {
  return accounting;
}

export function listImports(projectId?: string) {
  return imports.filter((i) => !projectId || i.project_id === projectId);
}
export function getImport(id: string) {
  return imports.find((i) => i.id === id) ?? null;
}
export function queueImport(input: {
  org_id: string;
  project_id: string;
  kind: ImportKind;
  filename: string;
  file_id: string;
  parsed: ParsedImport;
}) {
  const n = input.parsed.tasks.length;
  const dated = input.parsed.tasks.filter((t) => t.start_date).length;
  const row: ImportJob = {
    id: randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    kind: input.kind,
    filename: input.filename,
    file_id: input.file_id,
    status: n ? "parsed" : "failed",
    summary: [
      n ? `${n} task${n === 1 ? "" : "s"} found (${dated} with dates)` : "No tasks found",
      ...input.parsed.warnings,
    ].join(" · "),
    created_at: new Date().toISOString(),
    applied_at: null,
    created_count: null,
  };
  imports.unshift(row);
  touch("import_jobs");
  return row;
}
export function markImportApplied(id: string, created: number, projectLabel: string) {
  const job = getImport(id);
  if (!job) return null;
  job.status = "applied";
  job.applied_at = new Date().toISOString();
  job.created_count = created;
  job.summary = `${job.summary} · ${created} task${created === 1 ? "" : "s"} created in ${projectLabel}`;
  touch("import_jobs");
  return job;
}

export function listCustomReports() {
  return customReports;
}
export function saveCustomReport(input: Omit<CustomReportDef, "id">) {
  const row: CustomReportDef = { ...input, id: randomUUID() };
  customReports.push(row);
  touch("custom_report_defs");
  return row;
}

export function scaleBundle(projectId: string, orgId?: string) {
  return {
    projectId,
    drafts: listOfflineDrafts(projectId),
    compliance: listCompliance(orgId),
    incidents: listIncidents(projectId),
    payApps: listPayApps(projectId),
    rates: listRates(),
    apiKeys: listApiKeys(),
    webhooks: listWebhooks(),
    deliveries: listDeliveries(),
    imports: listImports(projectId),
    customReports: listCustomReports(),
  };
}
