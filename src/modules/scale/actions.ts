"use server";

import { z } from "zod";

import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { emitEvent } from "@/lib/events/emit";
import { logAudit } from "@/lib/audit/log";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import {
  addCompliance,
  applyImport,
  connectAccounting,
  connectCalendar,
  createApiKey,
  createIncident,
  createPayApp,
  createWebhook,
  deliverWebhook,
  queueImport,
  refreshRates,
  saveCustomReport,
  saveOfflineDraft,
  scaleBundle,
  submitPayApp,
  syncOfflineDrafts,
} from "@/modules/scale/store";

function boot() {
  ensureDemoSeed();
}

export async function scaleBundleAction(projectId?: string) {
  const session = await requireSession();
  boot();
  await requirePermission(session, "projects.view");
  return scaleBundle(projectId ?? DEMO_PROJECT_ID);
}

export async function saveOfflineDraftAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "field.create");
  boot();
  const kind = String(formData.get("kind") ?? "daily_log").trim();
  const body = String(formData.get("body") ?? "").trim();
  if (!body) return { ok: false as const, error: "Invalid" };
  const row = saveOfflineDraft({
    org_id: session.org_id,
    project_id: DEMO_PROJECT_ID,
    kind,
    payload: { body },
  });
  return { ok: true as const, row };
}

export async function syncOfflineDraftsAction() {
  const session = await requireSession();
  await requirePermission(session, "field.edit");
  const count = syncOfflineDrafts();
  return { ok: true as const, count };
}

export async function addComplianceAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "directory.edit");
  boot();
  const parsed = z
    .object({
      company_name: z.string().min(1),
      doc_type: z.string().min(1),
      expiry_date: z.string().min(4),
    })
    .safeParse({
      company_name: String(formData.get("company_name") ?? ""),
      doc_type: String(formData.get("doc_type") ?? ""),
      expiry_date: String(formData.get("expiry_date") ?? ""),
    });
  if (!parsed.success) return { ok: false as const, error: "Invalid" };
  const row = addCompliance({
    org_id: session.org_id,
    company_id: randomCompanyId(),
    ...parsed.data,
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "compliance.expiring",
    entity_type: "compliance_doc",
    entity_id: row.id,
    payload: { status: row.status, expiry_date: row.expiry_date },
  });
  return { ok: true as const, row };
}

function randomCompanyId() {
  return `co-${Date.now().toString(36)}`;
}

export async function createIncidentAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "field.create");
  boot();
  const title = String(formData.get("title") ?? "").trim();
  const severity = String(formData.get("severity") ?? "medium") as
    | "low"
    | "medium"
    | "high"
    | "critical";
  if (!title) return { ok: false as const, error: "Invalid" };
  const row = createIncident({
    org_id: session.org_id,
    project_id: DEMO_PROJECT_ID,
    title,
    severity,
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "safety.incident_reported",
    entity_type: "safety_incident",
    entity_id: row.id,
    project_id: row.project_id,
  });
  return { ok: true as const, row };
}

export async function createPayAppAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "budget.edit");
  boot();
  const parsed = z
    .object({
      period: z.string().min(1),
      amount_base: z.coerce.number().positive(),
    })
    .safeParse({
      period: String(formData.get("period") ?? ""),
      amount_base: formData.get("amount_base"),
    });
  if (!parsed.success) return { ok: false as const, error: "Invalid" };
  const row = createPayApp({
    org_id: session.org_id,
    project_id: DEMO_PROJECT_ID,
    ...parsed.data,
  });
  return { ok: true as const, row };
}

export async function submitPayAppAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "budget.edit");
  const row = submitPayApp(id);
  if (!row) return { ok: false as const, error: "not_found" };
  return { ok: true as const, row };
}

export async function refreshRatesAction() {
  const session = await requireSession();
  await requirePermission(session, "settings.view");
  const rates = refreshRates();
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "exchange_rates",
    entity_id: "feed",
    entity_label: "FX feed refresh",
  });
  return { ok: true as const, rates };
}

export async function createApiKeyAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "integrations.manage");
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { ok: false as const, error: "Invalid" };
  const { key, secret } = createApiKey({
    org_id: session.org_id,
    name,
    scopes: ["read", "projects.read"],
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "api_key",
    entity_id: key.id,
    entity_label: key.name,
  });
  return { ok: true as const, key: { ...key, hash: undefined }, secret };
}

export async function createWebhookAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "integrations.manage");
  const url = String(formData.get("url") ?? "").trim();
  if (!url) return { ok: false as const, error: "Invalid" };
  const row = createWebhook({
    org_id: session.org_id,
    url,
    events: ["*"],
  });
  return { ok: true as const, row };
}

export async function testWebhookAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "integrations.manage");
  const d = deliverWebhook(id, "ping.test");
  if (!d) return { ok: false as const, error: "not_found" };
  return { ok: true as const, delivery: d };
}

export async function connectCalendarAction(provider: "outlook" | "google") {
  const session = await requireSession();
  await requirePermission(session, "integrations.manage");
  const row = connectCalendar(provider);
  return { ok: true as const, row };
}

export async function connectAccountingAction(
  provider: "quickbooks" | "xero" | "sage"
) {
  const session = await requireSession();
  await requirePermission(session, "integrations.manage");
  const row = connectAccounting(provider);
  return { ok: true as const, row };
}

export async function queueImportAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "projects.edit");
  const kind = String(formData.get("kind") ?? "excel") as "excel" | "msp_xml";
  const filename = String(formData.get("filename") ?? "import.xlsx").trim();
  const row = queueImport({ kind, filename });
  return { ok: true as const, row };
}

export async function applyImportAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "projects.edit");
  const row = applyImport(id);
  if (!row) return { ok: false as const, error: "not_found" };
  return { ok: true as const, row };
}

export async function saveCustomReportAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "reports.export");
  const name = String(formData.get("name") ?? "").trim();
  const data_source = String(formData.get("data_source") ?? "tasks").trim();
  const columns = String(formData.get("columns") ?? "title,status")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const filters = String(formData.get("filters") ?? "");
  const chart = String(formData.get("chart") ?? "table");
  if (!name) return { ok: false as const, error: "Invalid" };
  const row = saveCustomReport({
    org_id: session.org_id,
    name,
    data_source,
    columns,
    filters,
    chart,
  });
  return { ok: true as const, row };
}
