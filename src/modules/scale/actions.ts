"use server";

import { z } from "zod";

import { ensureDemoSeed } from "@/lib/demo/seed";
import { fieldEditScopeNeeded } from "@/lib/permissions/scope";
import { emitEvent } from "@/lib/events/emit";
import { logAudit } from "@/lib/audit/log";
import { requirePermission } from "@/lib/permissions/check";
import { getFileObject, isUpload, readFileBytes, saveUpload } from "@/lib/files/store";
import { requireSession } from "@/modules/auth/actions";
import { bundleProjectForSession, projectForSession } from "@/modules/projects/resolve";
import { importKindFor, parseImport } from "@/modules/scale/import-parse";
import { getCompany } from "@/modules/directory/store";
import { createDailyLog } from "@/modules/field/daily-logs";
import {
  addCompliance,
  getImport,
  markImportApplied,
  createApiKey,
  createIncident,
  createPayApp,
  getPayApp,
  createWebhook,
  deliverWebhook,
  queueImport,
  listOfflineDrafts,
  scaleBundle,
  submitPayApp,
  syncOfflineDrafts,
} from "@/modules/scale/store";
import { commitBeforeReply } from "@/lib/persistence/request";

function boot() {
  ensureDemoSeed();
}

export async function scaleBundleAction(projectId?: string) {
  const session = await requireSession();
  boot();
  await requirePermission(session, "projects.view");
  const project = bundleProjectForSession(session, projectId);
  if (!project) {
    return {
      projectId: "",
      drafts: [],
      imports: [],
      payApps: [],
      webhooks: [],
      apiKeys: [],
      customReports: [],
      compliance: [],
      incidents: [],
      rates: [],
      deliveries: [],
    } as Awaited<ReturnType<typeof scaleBundle>> & {
      projectId: string;
    };
  }
  return {
    ...scaleBundle(project.id, session.org_id),
    projectId: project.id,
  };
}

export async function syncOfflineDraftsAction(projectId: string) {
  const session = await requireSession();
  boot();
  const project = projectForSession(session, projectId);
  if (!project) return { ok: false as const, error: "Choose a valid project." };
  const pending = listOfflineDrafts(project.id).filter(
    (d) => !d.synced && d.org_id === session.org_id
  );
  for (const draft of pending) {
    await requirePermission(session, "field.edit", {
      scopeNeeded: fieldEditScopeNeeded(session, draft.created_by),
      projectId: project.id,
      entityType: "offline_draft",
      entityId: draft.id,
    });
  }
  const result = syncOfflineDrafts(session.org_id, project.id, (d) =>
    createDailyLog({
      org_id: session.org_id,
      project_id: project.id,
      log_date: d.log_date,
      weather: "Not recorded",
      temperature_c: null,
      summary: d.body,
      workforce: 0,
      created_by: d.created_by,
    }).id
  );
  if (result.created) {
    await logAudit({
      session,
      org_id: session.org_id,
      action: "offline_drafts_synced",
      entity_type: "daily_log",
      entity_id: project.id,
      entity_label: `${result.created} offline draft(s)`,
      project_id: project.id,
      after_data: result,
    });
  }
  await commitBeforeReply(session);
  return { ok: true as const, ...result, drafts: listOfflineDrafts(project.id) };
}

export async function addComplianceAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "directory.edit");
  boot();
  const parsed = z
    .object({
      company_id: z.string().min(1),
      doc_type: z.string().trim().min(1).max(120),
      expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    })
    .safeParse({
      company_id: String(formData.get("company_id") ?? ""),
      doc_type: String(formData.get("doc_type") ?? ""),
      expiry_date: String(formData.get("expiry_date") ?? ""),
    });
  if (!parsed.success) return { ok: false as const, error: "Choose a company, document type and expiry date." };
  const company = getCompany(parsed.data.company_id);
  if (!company || company.org_id !== session.org_id) {
    return { ok: false as const, error: "Choose a company from the directory." };
  }
  const row = addCompliance({
    org_id: session.org_id,
    company_id: company.id,
    company_name: company.name,
    doc_type: parsed.data.doc_type,
    expiry_date: parsed.data.expiry_date,
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "compliance.expiring",
    entity_type: "compliance_doc",
    entity_id: row.id,
    payload: { status: row.status, expiry_date: row.expiry_date },
  });
  await commitBeforeReply(session);
  return { ok: true as const, row };
}

export async function createIncidentAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "field.create");
  boot();
  const project = projectForSession(session, formData.get("project_id"));
  if (!project) return { ok: false as const, error: "Choose a valid project." };
  const title = String(formData.get("title") ?? "").trim();
  const severity = String(formData.get("severity") ?? "medium") as
    | "low"
    | "medium"
    | "high"
    | "critical";
  if (!title) return { ok: false as const, error: "Invalid" };
  const row = createIncident({
    org_id: session.org_id,
    project_id: project.id,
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
  await commitBeforeReply(session);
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
  const project = projectForSession(session, formData.get("project_id"));
  if (!project) return { ok: false as const, error: "Choose a valid project." };
  const row = createPayApp({
    org_id: session.org_id,
    project_id: project.id,
    ...parsed.data,
  });
  await commitBeforeReply(session);
  return { ok: true as const, row };
}

export async function submitPayAppAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "budget.edit", { projectId: getPayApp(id)?.project_id });
  const row = submitPayApp(id);
  if (!row) return { ok: false as const, error: "not_found" };
  return { ok: true as const, row };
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
  await commitBeforeReply(session);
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
  await commitBeforeReply(session);
  return { ok: true as const, row };
}

export async function testWebhookAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "integrations.manage");
  const d = await deliverWebhook(id, "ping.test");
  if (!d) return { ok: false as const, error: "not_found" };
  return { ok: true as const, delivery: d };
}

export async function queueImportAction(formData: FormData) {
  const session = await requireSession();
  const project = projectForSession(session, formData.get("project_id"));
  if (!project) return { ok: false as const, error: "Choose a valid project." };
  await requirePermission(session, "schedule.import", {
    projectId: project.id,
  });
  const upload = formData.get("file");
  if (!isUpload(upload)) return { ok: false as const, error: "Choose a file to import." };
  const kind = importKindFor(upload.name);
  if (!kind) {
    const ext = upload.name.toLowerCase().split(".").pop();
    if (ext === "mpp") {
      const { mppRefuseMessage } = await import("@/modules/schedule/import/mpp-sidecar");
      return { ok: false as const, error: mppRefuseMessage() };
    }
    if (ext === "xer") {
      return {
        ok: false as const,
        error: "Use Project → Schedule → Import for Primavera XER (this page takes Excel, CSV and XML).",
      };
    }
    return { ok: false as const, error: "Use .xlsx, .csv or MS Project .xml files." };
  }
  let file;
  try {
    file = await saveUpload(upload, {
      org_id: session.org_id,
      project_id: project.id,
      purpose: "import",
      uploaded_by: session.sub,
    });
  } catch (err) {
    return { ok: false as const, error: (err as Error).message };
  }
  const bytes = readFileBytes(file);
  const parsed = parseImport(kind, new Uint8Array(bytes ?? []));
  const row = queueImport({
    org_id: session.org_id,
    project_id: project.id,
    kind,
    filename: file.filename,
    file_id: file.id,
    parsed,
  });
  await commitBeforeReply(session);
  return { ok: true as const, row };
}

export async function applyImportAction(id: string) {
  const session = await requireSession();
  const job = getImport(id);
  if (!job || job.org_id !== session.org_id || !job.project_id || !job.file_id)
    return { ok: false as const, error: "not_found" };
  await requirePermission(session, "schedule.import", {
    projectId: job.project_id,
  });
  if (job.status === "applied") return { ok: false as const, error: "Already applied" };
  const project = projectForSession(session, job.project_id);
  const file = getFileObject(job.file_id);
  const bytes = file ? readFileBytes(file) : null;
  if (!project || !bytes) return { ok: false as const, error: "Import file is missing" };
  const { parseSchedule } = await import("@/modules/schedule/import/parse");
  const { applyCanonical } = await import("@/modules/schedule/import/apply");
  const parsed = parseSchedule(job.filename, new Uint8Array(bytes));
  if (!parsed.ok) return { ok: false as const, error: parsed.error };
  const created = applyCanonical({
    org_id: session.org_id,
    project_id: project.id,
    filename: job.filename,
    actor: { id: session.sub, name: session.full_name },
    parsed: parsed.parsed,
  }).created;
  const row = markImportApplied(id, created, project.code || project.name)!;
  await logAudit({
    session,
    org_id: session.org_id,
    action: "import_applied",
    entity_type: "import_job",
    entity_id: row.id,
    entity_label: row.filename,
    project_id: project.id,
    after_data: { created },
  });
  await commitBeforeReply(session);
  return { ok: true as const, row };
}
