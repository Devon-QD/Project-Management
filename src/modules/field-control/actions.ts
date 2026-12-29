"use server";

import { z } from "zod";

import { ensureDemoSeed } from "@/lib/demo/seed";
import {
  conflictResult,
  expectedStampFromForm,
  isStaleStamp,
} from "@/lib/live/conflict";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { logAudit } from "@/lib/audit/log";
import { emitEvent } from "@/lib/events/emit";
import { requirePermission } from "@/lib/permissions/check";
import { fieldEditScopeNeeded } from "@/lib/permissions/scope";
import { requireSession } from "@/modules/auth/actions";
import {
  INSPECTION_TEMPLATES,
  addPin,
  answerRfi,
  assignRfi,
  assignSubmittal,
  createChangeOrder,
  createInspection,
  createMeeting,
  createPunch,
  createRfi,
  createSubmittal,
  decideChangeOrder,
  decideSubmittal,
  getChangeOrder,
  getFieldRecord,
  getPunch,
  punchDeleteBlock,
  ensureFieldControlSeed,
  listChangeOrders,
  listInspections,
  listMeetings,
  listPins,
  listPunch,
  listRfis,
  listSubmittals,
  listTrash,
  restoreTrash,
  setChangeOrderCostCode,
  softDelete,
  advancePunchStatus,
  updatePunch,
  updatePunchStatus,
  inspectionResultFromItems,
} from "@/modules/field-control/store";
import {
  applyApprovedChangeOrder,
  getCostCode,
  listCostCodes,
} from "@/modules/budget/store";
import {
  getDocument,
  listDeletedDocuments,
  listDocuments,
  restoreDocument,
  softDeleteDocument,
} from "@/modules/documents/store";
import {
  fileUrl,
  getFileObject,
  isImageMime,
  isUpload,
  saveUpload,
} from "@/lib/files/store";
import { formatDayMonth, formatIsoDate } from "@/lib/format";
import { bundleProjectForSession, projectForSession } from "@/modules/projects/resolve";
import { createTask } from "@/modules/tasks/store";
import { listLocalUsers } from "@/lib/auth/local-users";
import { mentionsToPlain } from "@/lib/mentions/tokens";
import { liveUserName, processMentions } from "@/modules/mentions/service";
import { notifyFieldRecipients } from "@/modules/notifications/engine";
import {
  FIELD_CONTROL_TABS,
  type FieldControlTab,
} from "@/modules/field-control/tabs";
import { commitBeforeReply } from "@/lib/persistence/request";

function boot() {
  ensureDemoSeed();
  ensureFieldControlSeed();
}

/** Draft and pending can be decided; anything else already was. */
function isOpenChangeOrder(row: { status: string }) {
  return row.status === "draft" || row.status === "pending";
}

function resolveProjectId(
  session: Awaited<ReturnType<typeof requireSession>>,
  formData: FormData
): string | null {
  const project = projectForSession(session, formData.get("project_id"));
  return project?.id ?? null;
}

function drawingSummaries(pid: string) {
  return listDocuments(pid).map((d) => {
    const rev =
      d.revisions.find((r) => r.revision === d.current_revision) ??
      d.revisions.at(-1);
    const file = rev?.file_id ? getFileObject(rev.file_id) : null;
    return {
      id: d.id,
      title: d.title,
      doc_type: d.doc_type,
      revision: d.current_revision,
      file_url: file ? fileUrl(file.id) : null,
      is_image: !!file && isImageMime(file.mime),
    };
  });
}

function trashForProject(pid: string) {
  return [
    ...listTrash(pid),
    ...listDeletedDocuments(pid).map((d) => ({
      kind: "document" as const,
      id: d.id,
      label: d.title,
      deleted_at: d.deleted_at!,
    })),
  ];
}

function loadFieldControlTabSlice(
  pid: string,
  tab: FieldControlTab
): Record<string, unknown> {
  switch (tab) {
    case "rfis":
      return { rfis: listRfis(pid) };
    case "submittals":
      return { submittals: listSubmittals(pid) };
    case "changes":
      return {
        changeOrders: listChangeOrders(pid),
        costCodes: listCostCodes(),
        rfis: listRfis(pid),
      };
    case "punch":
      return { punch: listPunch(pid) };
    case "inspections":
      return {
        inspections: listInspections(pid),
        templates: INSPECTION_TEMPLATES,
      };
    case "meetings":
      return { meetings: listMeetings(pid) };
    case "markups":
      return { pins: listPins(pid), drawings: drawingSummaries(pid) };
    case "trash":
      return { trash: trashForProject(pid) };
  }
}

export type FieldControlBundle = {
  rfis: ReturnType<typeof listRfis>;
  submittals: ReturnType<typeof listSubmittals>;
  changeOrders: ReturnType<typeof listChangeOrders>;
  costCodes: ReturnType<typeof listCostCodes>;
  punch: ReturnType<typeof listPunch>;
  inspections: ReturnType<typeof listInspections>;
  meetings: ReturnType<typeof listMeetings>;
  pins: ReturnType<typeof listPins>;
  drawings: ReturnType<typeof drawingSummaries>;
  templates: typeof INSPECTION_TEMPLATES;
  trash: ReturnType<typeof trashForProject>;
};

async function authorizeFieldControlProject(
  projectId?: string
): Promise<{ pid: string }> {
  const session = await requireSession();
  boot();
  const project = bundleProjectForSession(session, projectId);
  if (!project) {
    throw new Error("Choose a valid project.");
  }
  const pid = project.id;
  await requirePermission(session, "projects.view", { projectId: pid });
  return { pid };
}

/** Tab-scoped payload for Control — avoids loading every register on each navigation. */
export async function fieldControlTabAction(
  projectId: string,
  tab: FieldControlTab
) {
  const { pid } = await authorizeFieldControlProject(projectId);
  return loadFieldControlTabSlice(pid, tab) as Partial<FieldControlBundle>;
}

export async function fieldControlBundleAction(projectId?: string) {
  const { pid } = await authorizeFieldControlProject(projectId);
  return FIELD_CONTROL_TABS.reduce(
    (acc, t) => ({ ...acc, ...loadFieldControlTabSlice(pid, t) }),
    {} as FieldControlBundle
  );
}

export async function createRfiAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "rfis.create");
  boot();
  const project_id = resolveProjectId(session, formData);
  const subject = String(formData.get("subject") ?? "").trim();
  const question = String(formData.get("question") ?? "").trim();
  if (!project_id || !subject || !question)
    return { ok: false as const, error: "Invalid" };
  const due_date = String(formData.get("due_date") ?? "").trim() || null;
  const bicId = String(formData.get("ball_in_court_id") ?? "").trim() || null;
  const bic = bicId ? listLocalUsers().find((u) => u.id === bicId) : null;
  const rfi = createRfi({
    org_id: session.org_id,
    project_id,
    subject,
    question,
    due_date,
    ball_in_court_id: bic?.id ?? null,
    ball_in_court_name: bic?.full_name ?? null,
  });
  const href = `/projects/${rfi.project_id}/control?tab=rfis#rfi-${rfi.id}`;
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "rfi.created",
    entity_type: "rfi",
    entity_id: rfi.id,
    project_id: rfi.project_id,
  });
  await notifyFieldRecipients({
    org_id: session.org_id,
    project_id: rfi.project_id,
    event_key: rfi.ball_in_court_id ? "rfi.assigned" : "rfi.created",
    entity_type: "rfi",
    entity_id: rfi.id,
    title: `${rfi.number} ${rfi.subject}`,
    body: rfi.due_date
      ? `Due ${formatIsoDate(rfi.due_date)}. Ball in court: ${rfi.ball_in_court_name ?? "unassigned"}.`
      : rfi.question,
    href,
    actor: session,
    userIds: rfi.ball_in_court_id ? [rfi.ball_in_court_id] : undefined,
  });
  await processMentions({
    session,
    source_type: "rfi",
    source_id: rfi.id,
    source_label: `${rfi.number} ${rfi.subject}`,
    text: rfi.question,
    project_id: rfi.project_id,
  });
  await commitBeforeReply(session);
  return { ok: true as const, rfi };
}

export async function assignRfiAction(formData: FormData) {
  const session = await requireSession();
  const id = String(formData.get("id") ?? "").trim();
  await requirePermission(session, "rfis.edit", { projectId: getFieldRecord("rfi", id)?.project_id });
  const due_date = String(formData.get("due_date") ?? "").trim() || null;
  const bicId = String(formData.get("ball_in_court_id") ?? "").trim() || null;
  const bic = bicId ? listLocalUsers().find((u) => u.id === bicId) : null;
  const rfi = assignRfi(id, {
    due_date,
    ball_in_court_id: bic?.id ?? null,
    ball_in_court_name: bic?.full_name ?? null,
  });
  if (!rfi) return { ok: false as const, error: "not_found" };
  if (rfi.ball_in_court_id) {
    await notifyFieldRecipients({
      org_id: session.org_id,
      project_id: rfi.project_id,
      event_key: "rfi.assigned",
      entity_type: "rfi",
      entity_id: rfi.id,
      title: `${rfi.number} is with you`,
      body: rfi.due_date ? `Due ${formatIsoDate(rfi.due_date)}. ${rfi.subject}` : rfi.subject,
      href: `/projects/${rfi.project_id}/control?tab=rfis#rfi-${rfi.id}`,
      actor: session,
      userIds: [rfi.ball_in_court_id],
    });
  }
  return { ok: true as const, rfi };
}

export async function answerRfiAction(id: string, answer: string) {
  const session = await requireSession();
  await requirePermission(session, "rfis.edit", { projectId: getFieldRecord("rfi", id)?.project_id });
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
  await processMentions({
    session,
    source_type: "rfi",
    source_id: rfi.id,
    source_label: `${rfi.number} ${rfi.subject}`,
    text: answer,
    project_id: rfi.project_id,
  });
  await commitBeforeReply(session);
  return { ok: true as const, rfi };
}

export async function createSubmittalAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "submittals.create");
  boot();
  const project_id = resolveProjectId(session, formData);
  const title = String(formData.get("title") ?? "").trim();
  const spec_section = String(formData.get("spec_section") ?? "").trim();
  if (!project_id || !title) return { ok: false as const, error: "Invalid" };
  const due_date = String(formData.get("due_date") ?? "").trim() || null;
  const bicId = String(formData.get("ball_in_court_id") ?? "").trim() || null;
  const bic = bicId ? listLocalUsers().find((u) => u.id === bicId) : null;
  const row = createSubmittal({
    org_id: session.org_id,
    project_id,
    title,
    spec_section: spec_section || undefined,
    due_date,
    ball_in_court_id: bic?.id ?? null,
    ball_in_court_name: bic?.full_name ?? null,
  });
  const href = `/projects/${row.project_id}/control?tab=submittals`;
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "submittal.review_requested",
    entity_type: "submittal",
    entity_id: row.id,
    project_id: row.project_id,
  });
  await notifyFieldRecipients({
    org_id: session.org_id,
    project_id: row.project_id,
    event_key: "submittal.review_requested",
    entity_type: "submittal",
    entity_id: row.id,
    title: `${row.number} ${row.title}`,
    body: row.due_date
      ? `Review due ${formatIsoDate(row.due_date)}. Ball in court: ${row.ball_in_court_name ?? "unassigned"}.`
      : `§${row.spec_section}`,
    href,
    actor: session,
    userIds: row.ball_in_court_id ? [row.ball_in_court_id] : undefined,
  });
  await commitBeforeReply(session);
  return { ok: true as const, row };
}

export async function assignSubmittalAction(formData: FormData) {
  const session = await requireSession();
  const id = String(formData.get("id") ?? "").trim();
  await requirePermission(session, "submittals.approve", { projectId: getFieldRecord("submittal", id)?.project_id });
  const due_date = String(formData.get("due_date") ?? "").trim() || null;
  const bicId = String(formData.get("ball_in_court_id") ?? "").trim() || null;
  const bic = bicId ? listLocalUsers().find((u) => u.id === bicId) : null;
  const row = assignSubmittal(id, {
    due_date,
    ball_in_court_id: bic?.id ?? null,
    ball_in_court_name: bic?.full_name ?? null,
  });
  if (!row) return { ok: false as const, error: "not_found" };
  if (row.ball_in_court_id) {
    await notifyFieldRecipients({
      org_id: session.org_id,
      project_id: row.project_id,
      event_key: "submittal.review_requested",
      entity_type: "submittal",
      entity_id: row.id,
      title: `${row.number} is with you`,
      body: row.due_date ? `Due ${formatIsoDate(row.due_date)}. ${row.title}` : row.title,
      href: `/projects/${row.project_id}/control?tab=submittals`,
      actor: session,
      userIds: [row.ball_in_court_id],
    });
  }
  return { ok: true as const, row };
}

export async function decideSubmittalAction(
  id: string,
  status: "approved" | "approved_as_noted" | "revise_resubmit" | "rejected"
) {
  const session = await requireSession();
  await requirePermission(session, "submittals.approve", { projectId: getFieldRecord("submittal", id)?.project_id });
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
  await commitBeforeReply(session);
  return { ok: true as const, row };
}

export async function createChangeOrderAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "change_orders.create");
  boot();
  const project_id = resolveProjectId(session, formData);
  if (!project_id) return { ok: false as const, error: "Invalid" };
  const parsed = z
    .object({
      title: z.string().min(1),
      amount_base: z.coerce.number().nonnegative(),
      schedule_impact_days: z.coerce.number().int().nonnegative().default(0),
      linked_rfi_id: z.string().optional(),
      cost_code_id: z.string().optional(),
    })
    .safeParse({
      title: String(formData.get("title") ?? ""),
      amount_base: formData.get("amount_base"),
      schedule_impact_days: formData.get("schedule_impact_days") || 0,
      linked_rfi_id: String(formData.get("linked_rfi_id") ?? "") || undefined,
      cost_code_id: String(formData.get("cost_code_id") ?? "") || undefined,
    });
  if (!parsed.success) return { ok: false as const, error: "Invalid" };
  const { getPrimaryContract } = await import("@/modules/contracts/store");
  const { onVariationInstructed } = await import("@/modules/contracts/money");
  const { todayIsoAst } = await import("@/modules/contracts/calendar");
  const contract = getPrimaryContract(project_id);
  const instructedAt = todayIsoAst();
  const row = createChangeOrder({
    org_id: session.org_id,
    project_id,
    title: parsed.data.title,
    amount_base: parsed.data.amount_base,
    schedule_impact_days: parsed.data.schedule_impact_days,
    linked_rfi_id: parsed.data.linked_rfi_id ?? null,
    cost_code_id:
      parsed.data.cost_code_id && getCostCode(parsed.data.cost_code_id)
        ? parsed.data.cost_code_id
        : null,
    contract_id: contract?.id ?? null,
    variation_kind: contract ? "instruction" : null,
    instructed_at: contract ? instructedAt : null,
    instructed_by_role_key: contract
      ? contract.our_side === "engineer"
        ? "engineer"
        : contract.our_side === "employer"
          ? "employer"
          : "contractors_rep"
      : null,
  });
  if (contract) {
    onVariationInstructed({
      contract,
      variation: row,
      orgId: session.org_id,
      instructedAt,
    });
  }
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "change_order.submitted",
    entity_type: "change_order",
    entity_id: row.id,
    project_id: row.project_id,
  });
  await commitBeforeReply(session);
  return { ok: true as const, row };
}

export async function setChangeOrderCostCodeAction(
  id: string,
  costCodeId: string | null
) {
  const session = await requireSession();
  await requirePermission(session, "change_orders.create", { projectId: getChangeOrder(id)?.project_id });
  boot();
  if (costCodeId && !getCostCode(costCodeId))
    return { ok: false as const, error: "Invalid cost code" };
  const row = setChangeOrderCostCode(id, costCodeId);
  if (!row) return { ok: false as const, error: "not_found" };
  await commitBeforeReply(session);
  return { ok: true as const, row };
}

export async function decideChangeOrderAction(
  id: string,
  status: "approved" | "rejected"
) {
  const session = await requireSession();
  // Fresh from the database: another person may have decided it already.
  await reloadSqlCollections(new Set(["change_orders", "budget_lines"]), { force: true });
  const current = getChangeOrder(id);
  if (!current) return { ok: false as const, error: "not_found" };
  try {
    await requirePermission(session, "change_orders.approve", {
      projectId: current.project_id,
      amount: current.amount_base,
      entityType: "change_order",
      entityId: id,
    });
  } catch {
    return {
      ok: false as const,
      error: `You can't decide ${current.number}: it is above your approval limit, or you don't approve on this project.`,
    };
  }
  if (!isOpenChangeOrder(current)) {
    return {
      ok: false as const,
      error: `${current.number} was already ${current.status === "rejected" ? "rejected" : "approved"}.`,
    };
  }
  if (status === "approved") {
    if (!current.cost_code_id || !getCostCode(current.cost_code_id)) {
      return {
        ok: false as const,
        error: "Assign a cost code before approving so the budget is revised.",
      };
    }
  }
  const row = decideChangeOrder(id, status);
  if (!row) return { ok: false as const, error: "not_found" };
  if (status === "approved") {
    applyApprovedChangeOrder(row.project_id, row.cost_code_id ?? null, row.amount_base);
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
  await flushPersistence(null);
  return { ok: true as const, row };
}

export async function createPunchAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "punch.create");
  boot();
  const project_id = resolveProjectId(session, formData);
  const title = String(formData.get("title") ?? "").trim();
  const location = String(formData.get("location") ?? "").trim();
  if (!project_id || !title) return { ok: false as const, error: "Invalid" };
  const assigneeId = String(formData.get("assignee_id") ?? "").trim();
  const assignee = assigneeId ? listLocalUsers().find((u) => u.id === assigneeId) : null;
  const due = String(formData.get("due_date") ?? "").trim();
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) {
    return { ok: false as const, error: "Choose a valid date." };
  }
  const upload = formData.get("file");
  let photoUrl: string | null = null;
  if (isUpload(upload)) {
    if (!isImageMime(upload.type) || upload.type.includes("svg")) {
      return { ok: false as const, error: "The photo must be a picture." };
    }
    try {
      const file = await saveUpload(upload, {
        org_id: session.org_id,
        project_id,
        purpose: "site_photo",
        uploaded_by: session.sub,
      });
      photoUrl = fileUrl(file.id);
    } catch (err) {
      return { ok: false as const, error: (err as Error).message };
    }
  }
  const row = createPunch({
    org_id: session.org_id,
    project_id,
    title,
    location: location || "Site",
    created_by: session.sub,
    assignee_id: assignee?.id ?? null,
    assignee_name: assignee?.full_name ?? null,
    due_date: due || null,
    photo_url: photoUrl,
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "punch.assigned",
    entity_type: "punch",
    entity_id: row.id,
    project_id: row.project_id,
  });
  if (assignee) {
    await notifyFieldRecipients({
      org_id: session.org_id,
      project_id: row.project_id,
      event_key: "punch.assigned",
      entity_type: "punch",
      entity_id: row.id,
      title: `Punch item for you: ${row.title}`,
      body: [row.location, row.due_date ? `Fix by ${formatDayMonth(row.due_date)}` : ""]
        .filter(Boolean)
        .join(". "),
      href: `/projects/${row.project_id}/field/punch`,
      actor: session,
      userIds: [assignee.id],
    });
  }
  await commitBeforeReply(session);
  return { ok: true as const, row };
}

export async function updatePunchAction(
  id: string,
  status: "open" | "in_progress" | "ready_for_inspection" | "closed",
  expectedUpdatedAt?: string | null
) {
  const session = await requireSession();
  await reloadSqlCollections(new Set(["punch_items"]), { force: true });
  const existing = getPunch(id);
  await requirePermission(session, "punch.edit", {
    projectId: existing?.project_id,
    scopeNeeded: fieldEditScopeNeeded(session, existing?.created_by),
    entityType: "punch",
    entityId: id,
  });
  if (isStaleStamp(existing?.updated_at, expectedUpdatedAt)) {
    return conflictResult({ row: existing });
  }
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
  await commitBeforeReply(session);
  return { ok: true as const, row };
}

export async function updatePunchFieldsAction(formData: FormData) {
  const session = await requireSession();
  const id = String(formData.get("id") ?? "");
  await reloadSqlCollections(new Set(["punch_items"]), { force: true });
  const existing = getPunch(id);
  if (!existing) return { ok: false as const, error: "not_found" };
  await requirePermission(session, "punch.edit", {
    projectId: existing.project_id,
    scopeNeeded: fieldEditScopeNeeded(session, existing.created_by),
    entityType: "punch",
    entityId: id,
  });
  if (isStaleStamp(existing.updated_at, expectedStampFromForm(formData))) {
    return conflictResult({ row: existing });
  }
  const title = String(formData.get("title") ?? "").trim();
  const location = String(formData.get("location") ?? "").trim();
  if (!title) return { ok: false as const, error: "Enter a title." };
  const row = updatePunch(id, {
    title,
    location: location || existing.location,
  });
  if (!row) return { ok: false as const, error: "not_found" };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "punch",
    entity_id: row.id,
    entity_label: row.title,
    project_id: row.project_id,
  });
  await commitBeforeReply(session);
  return { ok: true as const, row };
}

export async function deletePunchAction(id: string) {
  const session = await requireSession();
  const existing = getPunch(id);
  if (!existing) return { ok: false as const, error: "not_found" };
  try {
    await requirePermission(session, "punch.delete", {
      projectId: existing.project_id,
      scopeNeeded: fieldEditScopeNeeded(session, existing.created_by),
      entityType: "punch",
      entityId: id,
    });
  } catch {
    await requirePermission(session, "punch.edit", {
      projectId: existing.project_id,
      scopeNeeded: fieldEditScopeNeeded(session, existing.created_by),
      entityType: "punch",
      entityId: id,
    });
  }
  const blocked = punchDeleteBlock(id);
  if (blocked) return { ok: false as const, error: blocked };
  softDelete("punch", id);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "delete",
    entity_type: "punch",
    entity_id: id,
    entity_label: existing.title,
    project_id: existing.project_id,
  });
  await commitBeforeReply(session);
  return { ok: true as const };
}

export async function advancePunchAction(
  id: string,
  expectedUpdatedAt?: string | null
) {
  const session = await requireSession();
  await reloadSqlCollections(new Set(["punch_items"]), { force: true });
  const existing = getPunch(id);
  await requirePermission(session, "punch.edit", {
    projectId: existing?.project_id,
    scopeNeeded: fieldEditScopeNeeded(session, existing?.created_by),
    entityType: "punch",
    entityId: id,
  });
  if (isStaleStamp(existing?.updated_at, expectedUpdatedAt)) {
    return conflictResult({ row: existing });
  }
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
  await commitBeforeReply(session);
  return { ok: true as const, row };
}

export async function createInspectionAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "field.create");
  boot();
  const project = projectForSession(session, formData.get("project_id"));
  const title = String(formData.get("title") ?? "").trim();
  const rawResult = String(formData.get("result") ?? "pending");
  const chosen = (["pass", "fail", "pending"].includes(rawResult) ? rawResult : "pending") as
    | "pass"
    | "fail"
    | "pending";
  const template_id = String(formData.get("template_id") ?? "") || null;
  if (!project || !title) return { ok: false as const, error: "Enter a title for the inspection." };
  const project_id = project.id;
  const template = template_id ? INSPECTION_TEMPLATES.find((t) => t.id === template_id) : null;
  if (template_id && !template) return { ok: false as const, error: "Unknown checklist template." };
  const items = (template?.items ?? []).map((label, idx) => {
    const v = String(formData.get(`item_${idx}`) ?? "na");
    return {
      label,
      passed: v === "pass" ? true : v === "fail" ? false : null,
      note: String(formData.get(`item_note_${idx}`) ?? "").trim().slice(0, 500),
    };
  });
  const row = createInspection({
    org_id: session.org_id,
    project_id,
    created_by: session.sub,
    title,
    result: items.length ? inspectionResultFromItems(items, chosen) : chosen,
    template_id,
    items,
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
  await commitBeforeReply(session);
  return {
    ok: true as const,
    row: { ...row, items },
    punch: row.punch_id
      ? listPunch(project_id).find((p) => p.id === row.punch_id) ?? null
      : null,
  };
}

export async function createMeetingAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "meetings.create");
  boot();
  const project_id = resolveProjectId(session, formData);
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
  await processMentions({
    session,
    source_type: "meeting",
    source_id: row.id,
    source_label: row.title,
    text: notes,
    project_id: row.project_id,
  });
  await commitBeforeReply(session);
  return { ok: true as const, row };
}

export async function addPinAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "documents.edit");
  boot();
  const project = projectForSession(session, formData.get("project_id"));
  const note = String(formData.get("note") ?? "").trim();
  const x = Number(formData.get("x") ?? 50);
  const y = Number(formData.get("y") ?? 50);
  if (!project || !note) return { ok: false as const, error: "Choose a project and write a note." };
  if (!(x >= 0 && x <= 100 && y >= 0 && y <= 100)) {
    return { ok: false as const, error: "Pin position is off the drawing." };
  }
  const project_id = project.id;
  const docId = String(formData.get("document_id") ?? "").trim();
  const doc = docId ? getDocument(docId) : null;
  if (docId && (!doc || doc.project_id !== project_id || doc.org_id !== session.org_id)) {
    return { ok: false as const, error: "Choose a drawing from this project." };
  }
  const row = addPin({
    org_id: session.org_id,
    project_id,
    document_id: doc?.id ?? null,
    x,
    y,
    note,
  });
  await processMentions({
    session,
    source_type: "drawing_pin",
    source_id: row.id,
    source_label: mentionsToPlain(note, liveUserName).slice(0, 60),
    text: note,
    project_id: row.project_id,
  });
  await commitBeforeReply(session);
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
  id: string
) {
  const session = await requireSession();
  const row = kind === "document" ? getDocument(id) : getFieldRecord(kind, id);
  if (!row) return { ok: false as const, error: "not_found" };
  await requirePermission(session, "projects.edit", { projectId: row.project_id });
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
    project_id: row.project_id,
  });
  await commitBeforeReply(session);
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
  const row = kind === "document" ? getDocument(id) : getFieldRecord(kind, id);
  if (!row) return { ok: false as const, error: "not_found" };
  await requirePermission(session, "projects.edit", { projectId: row.project_id });
  if (kind === "document") restoreDocument(id);
  else restoreTrash(kind, id);
  await commitBeforeReply(session);
  return { ok: true as const };
}
