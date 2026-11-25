"use server";

import { z } from "zod";

import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { logAudit } from "@/lib/audit/log";
import { emitEvent } from "@/lib/events/emit";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import {
  AUTOMATION_RECIPES,
  INSPECTION_TEMPLATES,
  addPin,
  answerRfi,
  createAutomation,
  createChangeOrder,
  createInspection,
  createMeeting,
  createPunch,
  createRfi,
  createSubmittal,
  decideChangeOrder,
  decideSubmittal,
  ensureFieldControlSeed,
  installRecipe,
  listAutomationRuns,
  listAutomations,
  listChangeOrders,
  listInspections,
  listMeetings,
  listPins,
  listPunch,
  listRfis,
  listSubmittals,
  listTrash,
  restoreTrash,
  runAutomation,
  softDelete,
  toggleAutomation,
  advancePunchStatus,
  updatePunchStatus,
} from "@/modules/field-control/store";
import { applyApprovedChangeOrder } from "@/modules/budget/store";
import {
  listDeletedDocuments,
  restoreDocument,
  softDeleteDocument,
} from "@/modules/documents/store";
import { getProject } from "@/modules/projects/store";
import { createTask } from "@/modules/tasks/store";

function boot() {
  ensureDemoSeed();
  ensureFieldControlSeed();
}

/** Prefer form project_id; fall back to demo only when missing/invalid. */
function resolveProjectId(formData: FormData): string | null {
  const raw = String(formData.get("project_id") ?? "").trim();
  const candidate = raw || DEMO_PROJECT_ID;
  return getProject(candidate) ? candidate : null;
}

export async function fieldControlBundleAction(projectId?: string) {
  const session = await requireSession();
  boot();
  const pid = projectId ?? DEMO_PROJECT_ID;
  await requirePermission(session, "projects.view");
  return {
    rfis: listRfis(pid),
    submittals: listSubmittals(pid),
    changeOrders: listChangeOrders(pid),
    punch: listPunch(pid),
    inspections: listInspections(pid),
    meetings: listMeetings(pid),
    automations: listAutomations(),
    automationRuns: listAutomationRuns(),
    recipes: AUTOMATION_RECIPES.map((r) => ({ ...r })),
    pins: listPins(pid),
    templates: INSPECTION_TEMPLATES,
    trash: [
      ...listTrash(pid),
      ...listDeletedDocuments(pid).map((d) => ({
        kind: "document" as const,
        id: d.id,
        label: d.title,
        deleted_at: d.deleted_at!,
      })),
    ],
  };
}

export async function createRfiAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "rfis.create");
  boot();
  const project_id = resolveProjectId(formData);
  const subject = String(formData.get("subject") ?? "").trim();
  const question = String(formData.get("question") ?? "").trim();
  if (!project_id || !subject || !question)
    return { ok: false as const, error: "Invalid" };
  const rfi = createRfi({
    org_id: session.org_id,
    project_id,
    subject,
    question,
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "rfi.created",
    entity_type: "rfi",
    entity_id: rfi.id,
    project_id: rfi.project_id,
  });
  return { ok: true as const, rfi };
}

export async function answerRfiAction(id: string, answer: string) {
  const session = await requireSession();
  await requirePermission(session, "rfis.edit");
  const rfi = answerRfi(id, answer);
  if (!rfi) return { ok: false as const, error: "not_found" };
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "rfi.answered",
    entity_type: "rfi",
    entity_id: rfi.id,
    project_id: rfi.project_id,
    payload: { status: rfi.status },
  });
  return { ok: true as const, rfi };
}

export async function createSubmittalAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "submittals.create");
  boot();
  const project_id = resolveProjectId(formData);
  const title = String(formData.get("title") ?? "").trim();
  const spec_section = String(formData.get("spec_section") ?? "").trim();
  if (!project_id || !title) return { ok: false as const, error: "Invalid" };
  const row = createSubmittal({
    org_id: session.org_id,
    project_id,
    title,
    spec_section: spec_section || undefined,
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "submittal.review_requested",
    entity_type: "submittal",
    entity_id: row.id,
    project_id: row.project_id,
  });
  return { ok: true as const, row };
}

export async function decideSubmittalAction(
  id: string,
  status: "approved" | "approved_as_noted" | "revise_resubmit" | "rejected"
) {
  const session = await requireSession();
  await requirePermission(session, "submittals.approve");
  const row = decideSubmittal(id, status);
  if (!row) return { ok: false as const, error: "not_found" };
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "submittal.returned",
    entity_type: "submittal",
    entity_id: row.id,
    project_id: row.project_id,
    payload: { status },
  });
  return { ok: true as const, row };
}

export async function createChangeOrderAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "change_orders.create");
  boot();
  const project_id = resolveProjectId(formData);
  if (!project_id) return { ok: false as const, error: "Invalid" };
  const parsed = z
    .object({
      title: z.string().min(1),
      amount_base: z.coerce.number().nonnegative(),
      schedule_impact_days: z.coerce.number().int().nonnegative().default(0),
      linked_rfi_id: z.string().optional(),
    })
    .safeParse({
      title: String(formData.get("title") ?? ""),
      amount_base: formData.get("amount_base"),
      schedule_impact_days: formData.get("schedule_impact_days") || 0,
      linked_rfi_id: String(formData.get("linked_rfi_id") ?? "") || undefined,
    });
  if (!parsed.success) return { ok: false as const, error: "Invalid" };
  const row = createChangeOrder({
    org_id: session.org_id,
    project_id,
    title: parsed.data.title,
    amount_base: parsed.data.amount_base,
    schedule_impact_days: parsed.data.schedule_impact_days,
    linked_rfi_id: parsed.data.linked_rfi_id ?? null,
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "change_order.submitted",
    entity_type: "change_order",
    entity_id: row.id,
    project_id: row.project_id,
  });
  return { ok: true as const, row };
}

export async function decideChangeOrderAction(
  id: string,
  status: "approved" | "rejected"
) {
  const session = await requireSession();
  await requirePermission(session, "change_orders.approve");
  const row = decideChangeOrder(id, status);
  if (!row) return { ok: false as const, error: "not_found" };
  if (status === "approved") {
    applyApprovedChangeOrder(row.project_id, row.amount_base);
    decideChangeOrder(id, "executed");
    row.status = "executed";
  }
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key:
      status === "approved" ? "change_order.approved" : "change_order.rejected",
    entity_type: "change_order",
    entity_id: row.id,
    project_id: row.project_id,
    payload: { amount_base: row.amount_base, status: row.status },
  });
  return { ok: true as const, row };
}

export async function createPunchAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "punch.create");
  boot();
  const project_id = resolveProjectId(formData);
  const title = String(formData.get("title") ?? "").trim();
  const location = String(formData.get("location") ?? "").trim();
  if (!project_id || !title) return { ok: false as const, error: "Invalid" };
  const row = createPunch({
    org_id: session.org_id,
    project_id,
    title,
    location: location || "Site",
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "punch.assigned",
    entity_type: "punch",
    entity_id: row.id,
    project_id: row.project_id,
  });
  return { ok: true as const, row };
}

export async function updatePunchAction(
  id: string,
  status: "open" | "in_progress" | "ready_for_inspection" | "closed"
) {
  const session = await requireSession();
  await requirePermission(session, "punch.edit");
  const row = updatePunchStatus(id, status);
  if (!row) return { ok: false as const, error: "not_found" };
  const key =
    status === "ready_for_inspection"
      ? "punch.ready_for_inspection"
      : status === "closed"
        ? "punch.closed"
        : "punch.assigned";
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: key,
    entity_type: "punch",
    entity_id: row.id,
    project_id: row.project_id,
    payload: { status },
  });
  return { ok: true as const, row };
}

export async function advancePunchAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "punch.edit");
  const row = advancePunchStatus(id);
  if (!row) return { ok: false as const, error: "not_found" };
  const key =
    row.status === "ready_for_inspection"
      ? "punch.ready_for_inspection"
      : row.status === "closed"
        ? "punch.closed"
        : "punch.assigned";
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: key,
    entity_type: "punch",
    entity_id: row.id,
    project_id: row.project_id,
    payload: { status: row.status },
  });
  return { ok: true as const, row };
}

export async function createInspectionAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "field.create");
  boot();
  const project_id = resolveProjectId(formData);
  const title = String(formData.get("title") ?? "").trim();
  const result = String(formData.get("result") ?? "pending") as
    | "pass"
    | "fail"
    | "pending";
  const template_id = String(formData.get("template_id") ?? "") || null;
  if (!project_id || !title) return { ok: false as const, error: "Invalid" };
  const row = createInspection({
    org_id: session.org_id,
    project_id,
    title,
    result,
    template_id,
  });
  if (row.result === "fail") {
    await emitEvent({
      session,
      org_id: session.org_id,
      event_key: "inspection.failed",
      entity_type: "inspection",
      entity_id: row.id,
      project_id: row.project_id,
      payload: { punch_id: row.punch_id },
    });
  }
  return {
    ok: true as const,
    row,
    punch: row.punch_id
      ? listPunch(project_id).find((p) => p.id === row.punch_id) ?? null
      : null,
  };
}

export async function createMeetingAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "meetings.create");
  boot();
  const project_id = resolveProjectId(formData);
  const title = String(formData.get("title") ?? "").trim();
  const meeting_at = String(formData.get("meeting_at") ?? new Date().toISOString());
  const notes = String(formData.get("notes") ?? "");
  const action_item = String(formData.get("action_item") ?? "").trim();
  if (!project_id || !title) return { ok: false as const, error: "Invalid" };
  let action_task_id: string | null = null;
  if (action_item) {
    const task = createTask({
      org_id: session.org_id,
      project_id,
      title: action_item,
      description: `From meeting: ${title}`,
      priority: "high",
    });
    action_task_id = task.id;
    await emitEvent({
      session,
      org_id: session.org_id,
      event_key: "meeting.action_assigned",
      entity_type: "meeting",
      entity_id: task.id,
      project_id,
      payload: { action_item },
    });
  }
  const row = createMeeting({
    org_id: session.org_id,
    project_id,
    title,
    meeting_at,
    notes,
    action_item: action_item || null,
    action_task_id,
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "meeting.minutes_published",
    entity_type: "meeting",
    entity_id: row.id,
    project_id: row.project_id,
  });
  return { ok: true as const, row };
}

export async function toggleAutomationAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "automations.edit");
  const row = toggleAutomation(id);
  if (!row) return { ok: false as const, error: "not_found" };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "automation",
    entity_id: row.id,
    entity_label: row.name,
    after_data: { enabled: row.enabled },
  });
  return { ok: true as const, row };
}

export async function createAutomationAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "automations.create");
  const name = String(formData.get("name") ?? "").trim();
  const trigger = String(formData.get("trigger") ?? "").trim();
  const action = String(formData.get("action") ?? "").trim();
  if (!name || !trigger || !action) return { ok: false as const, error: "Invalid" };
  const row = createAutomation({
    org_id: session.org_id,
    name,
    trigger,
    action,
    enabled: true,
    recipe: "custom",
  });
  return { ok: true as const, row };
}

export async function installRecipeAction(recipeId: string) {
  const session = await requireSession();
  await requirePermission(session, "automations.create");
  const row = installRecipe(session.org_id, recipeId);
  if (!row) return { ok: false as const, error: "not_found" };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "automation",
    entity_id: row.id,
    entity_label: row.name,
    after_data: { recipe: row.recipe, actor: `Automation: ${row.name}` },
  });
  return { ok: true as const, row };
}

export async function runAutomationAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "automations.edit");
  const result = runAutomation(id);
  if (!result) return { ok: false as const, error: "disabled_or_missing" };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "automation_run",
    entity_id: result.run.id,
    entity_label: result.run.result,
  });
  return { ok: true as const, ...result, runs: listAutomationRuns() };
}

export async function addPinAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "documents.edit");
  boot();
  const project_id = resolveProjectId(formData);
  const note = String(formData.get("note") ?? "").trim();
  const x = Number(formData.get("x") ?? 50);
  const y = Number(formData.get("y") ?? 50);
  if (!project_id || !note) return { ok: false as const, error: "Invalid" };
  const row = addPin({
    org_id: session.org_id,
    project_id,
    document_id: null,
    x,
    y,
    note,
  });
  return { ok: true as const, row };
}

export async function softDeleteAction(
  kind:
    | "rfi"
    | "submittal"
    | "change_order"
    | "punch"
    | "inspection"
    | "meeting"
    | "document"
    | "pin",
  id: string,
  projectId?: string
) {
  const session = await requireSession();
  await requirePermission(session, "projects.edit");
  if (kind === "document") {
    softDeleteDocument(id);
  } else {
    softDelete(kind, id);
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "delete",
    entity_type: kind,
    entity_id: id,
    project_id: projectId ?? DEMO_PROJECT_ID,
  });
  return { ok: true as const };
}

export async function restoreTrashAction(
  kind:
    | "rfi"
    | "submittal"
    | "change_order"
    | "punch"
    | "inspection"
    | "meeting"
    | "document"
    | "pin",
  id: string
) {
  const session = await requireSession();
  await requirePermission(session, "projects.edit");
  if (kind === "document") restoreDocument(id);
  else restoreTrash(kind, id);
  return { ok: true as const };
}
