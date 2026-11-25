"use server";

import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { getProject } from "@/modules/projects/store";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { logAudit } from "@/lib/audit/log";
import {
  approveAiSummary,
  extendBundle,
  generateAiSummary,
  sendTestAlert,
  toggleAlertChannel,
  touchPortalLogin,
} from "@/modules/extend/store";

function boot() {
  ensureDemoSeed();
}

export async function extendBundleAction(projectId?: string) {
  const session = await requireSession();
  boot();
  await requirePermission(session, "projects.view");
  return extendBundle(projectId ?? DEMO_PROJECT_ID);
}

export async function simulatePortalLoginAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "projects.edit");
  const row = touchPortalLogin(id);
  if (!row) return { ok: false as const, error: "not_found" };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "login",
    entity_type: "portal_user",
    entity_id: row.id,
    entity_label: row.email,
  });
  return { ok: true as const, row };
}

export async function toggleAlertChannelAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "integrations.manage");
  const row = toggleAlertChannel(id);
  if (!row) return { ok: false as const, error: "not_found" };
  return { ok: true as const, row };
}

export async function sendTestAlertAction(id: string, body: string) {
  const session = await requireSession();
  await requirePermission(session, "integrations.manage");
  const delivery = sendTestAlert(id, body || "PM-TU test alert");
  if (!delivery) return { ok: false as const, error: "disabled_or_missing" };
  return { ok: true as const, delivery };
}

export async function generateAiSummaryAction(
  kind: "weekly" | "portfolio" | "risk"
) {
  const session = await requireSession();
  await requirePermission(session, "reports.export");
  boot();
  const project = getProject(DEMO_PROJECT_ID);
  const row = generateAiSummary({
    org_id: session.org_id,
    project_id: DEMO_PROJECT_ID,
    kind,
    projectName: project?.name ?? "Demo project",
  });
  return { ok: true as const, row };
}

export async function approveAiSummaryAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "reports.export");
  const row = approveAiSummary(id, session.email);
  if (!row) return { ok: false as const, error: "not_found" };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "approve",
    entity_type: "ai_summary",
    entity_id: row.id,
    entity_label: row.kind,
  });
  return { ok: true as const, row };
}
