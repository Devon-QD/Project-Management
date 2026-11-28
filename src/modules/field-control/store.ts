import { randomUUID } from "node:crypto";
import { dismissLinkedNotices } from "@/modules/notifications/dismiss";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";
import {
  markSeeded,
  nextSequence,
  persistentArray,
  skipDemoSeed,
  touch,
} from "@/lib/persistence/state";

function kickField(...keys: string[]) {
  for (const key of keys) touch(key);
}

export type Rfi = {
  id: string;
  org_id: string;
  project_id: string;
  number: string;
  subject: string;
  question: string;
  status: "open" | "answered" | "closed";
  answer: string | null;
  ball_in_court_id: string | null;
  ball_in_court_name: string | null;
  due_date: string | null;
  deleted_at: string | null;
};

export type Submittal = {
  id: string;
  org_id: string;
  project_id: string;
  number: string;
  title: string;
  spec_section: string;
  status:
    | "draft"
    | "submitted"
    | "under_review"
    | "approved"
    | "approved_as_noted"
    | "revise_resubmit"
    | "rejected";
  ball_in_court_id: string | null;
  ball_in_court_name: string | null;
  due_date: string | null;
  deleted_at: string | null;
};

export type ChangeOrder = {
  id: string;
  org_id: string;
  project_id: string;
  number: string;
  title: string;
  amount_base: number;
  schedule_impact_days: number;
  linked_rfi_id: string | null;
  /** Budget line the amount revises on approval; null = unallocated. */
  cost_code_id: string | null;
  status: "draft" | "pending" | "approved" | "rejected" | "executed";
  deleted_at: string | null;
  contract_id?: string | null;
  variation_kind?: string | null;
  clause_ref_id?: string | null;
  instructed_at?: string | null;
  instructed_by_role_key?: string | null;
  proposal_due_at?: string | null;
  claim_id?: string | null;
  section_id?: string | null;
};

export type PunchItem = {
  id: string;
  org_id: string;
  project_id: string;
  title: string;
  location: string;
  status: "open" | "in_progress" | "ready_for_inspection" | "closed";
  deleted_at: string | null;
  created_by?: string | null;
  updated_at?: string | null;
};

export type InspectionTemplate = {
  id: string;
  name: string;
  items: string[];
};

export type Inspection = {
  id: string;
  org_id: string;
  project_id: string;
  title: string;
  template_id: string | null;
  result: "pass" | "fail" | "pending";
  inspected_at: string;
  punch_id: string | null;
  deleted_at: string | null;
  created_by?: string | null;
  /** Per-checklist-item outcomes (child table inspection_item_results). */
  items?: InspectionItemResult[];
};

export type InspectionItemResult = {
  label: string;
  /** null = not applicable / not checked. */
  passed: boolean | null;
  note: string;
};

export const INSPECTION_TEMPLATES: InspectionTemplate[] = persistentArray<InspectionTemplate>("inspection_templates", () => [
  {
    id: "tmpl-pour",
    name: "Concrete pour checklist",
    items: ["Formwork secure", "Rebar clearances", "Weather OK"],
  },
  {
    id: "tmpl-handover",
    name: "Handover QA",
    items: ["Finishes complete", "Punch cleared", "Docs issued"],
  },
]);

export type Meeting = {
  id: string;
  org_id: string;
  project_id: string;
  title: string;
  meeting_at: string;
  notes: string;
  action_item: string | null;
  action_task_id: string | null;
  deleted_at: string | null;
};

export type Automation = {
  id: string;
  org_id: string;
  name: string;
  trigger: string;
  action: string;
  enabled: boolean;
  recipe: string;
};

export type AutomationRun = {
  id: string;
  automation_id: string;
  ran_at: string;
  result: string;
};

export const AUTOMATION_RECIPES = [
  {
    id: "po_delivered_ready",
    name: "PO delivered → task ready",
    trigger: "delivery.received",
    action: "task.set_ready",
  },
  {
    id: "task_overdue_alert",
    name: "Task overdue 3 days → notify PM",
    trigger: "task.overdue_3d",
    action: "notify.project_managers",
  },
  {
    id: "rfi_answered_reopen",
    name: "RFI answered → notify + reopen task",
    trigger: "rfi.answered",
    action: "task.reopen_linked",
  },
  {
    id: "daily_log_missing",
    name: "Daily log missing 18:00 → remind site",
    trigger: "daily_log.missing",
    action: "notify.site_supervisor",
  },
  {
    id: "co_approved_budget",
    name: "CO approved → update budget + notify",
    trigger: "change_order.approved",
    action: "budget.apply_and_notify",
  },
] as const;

export type DrawingPin = {
  id: string;
  org_id: string;
  project_id: string;
  document_id: string | null;
  x: number;
  y: number;
  note: string;
  deleted_at: string | null;
};

const rfis: Rfi[] = persistentArray<Rfi>("rfis", () => []);
const submittals: Submittal[] = persistentArray<Submittal>("submittals", () => []);
const changes: ChangeOrder[] = persistentArray<ChangeOrder>("change_orders", () => []);
const punch: PunchItem[] = persistentArray<PunchItem>("punch_items", () => []);
const inspections: Inspection[] = persistentArray<Inspection>("inspections", () => []);
const meetings: Meeting[] = persistentArray<Meeting>("meetings", () => []);
const automations: Automation[] = persistentArray<Automation>("automations", () => [
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    name: "Late delivery → notify PM",
    trigger: "delivery.late",
    action: "notify.project_managers",
    enabled: true,
    recipe: "late_delivery_alert",
  },
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    name: "RFI unanswered 5 days → escalate",
    trigger: "rfi.open_aging",
    action: "notify.admins",
    enabled: true,
    recipe: "rfi_aging",
  },
]);
const automationRuns: AutomationRun[] = persistentArray<AutomationRun>("automation_runs", () => []);
const pins: DrawingPin[] = persistentArray<DrawingPin>("drawing_pins", () => []);


export function listRfis(projectId: string) {
  return rfis.filter((r) => r.project_id === projectId && !r.deleted_at);
}
export function listAllRfis() {
  return rfis.filter((r) => !r.deleted_at);
}

export function createRfi(input: {
  org_id: string;
  project_id: string;
  subject: string;
  question: string;
  ball_in_court_id?: string | null;
  ball_in_court_name?: string | null;
  due_date?: string | null;
}) {
  const row: Rfi = {
    id: randomUUID(),
    number: `RFI-${String(nextSequence("field-control.rfi")).padStart(3, "0")}`,
    status: "open",
    answer: null,
    ball_in_court_id: input.ball_in_court_id ?? null,
    ball_in_court_name: input.ball_in_court_name ?? null,
    due_date: input.due_date ?? null,
    deleted_at: null,
    org_id: input.org_id,
    project_id: input.project_id,
    subject: input.subject,
    question: input.question,
  };
  rfis.push(row);
  kickField("rfis");
  return row;
}

export function assignRfi(
  id: string,
  patch: {
    ball_in_court_id?: string | null;
    ball_in_court_name?: string | null;
    due_date?: string | null;
  }
) {
  const r = rfis.find((x) => x.id === id && !x.deleted_at);
  if (!r) return null;
  if (patch.ball_in_court_id !== undefined) r.ball_in_court_id = patch.ball_in_court_id;
  if (patch.ball_in_court_name !== undefined)
    r.ball_in_court_name = patch.ball_in_court_name;
  if (patch.due_date !== undefined) r.due_date = patch.due_date;
  kickField("rfis");
  return r;
}
export function answerRfi(id: string, answer: string) {
  const r = rfis.find((x) => x.id === id);
  if (!r) return null;
  r.answer = answer;
  r.status = "answered";
  return r;
}

export function listSubmittals(projectId: string) {
  return submittals.filter((s) => s.project_id === projectId && !s.deleted_at);
}
export function listAllSubmittals() {
  return submittals.filter((s) => !s.deleted_at);
}
export function createSubmittal(input: {
  org_id: string;
  project_id: string;
  title: string;
  spec_section?: string;
  ball_in_court_id?: string | null;
  ball_in_court_name?: string | null;
  due_date?: string | null;
}) {
  const row: Submittal = {
    id: randomUUID(),
    number: `SUB-${String(nextSequence("field-control.submittal")).padStart(3, "0")}`,
    status: "submitted",
    spec_section: input.spec_section ?? "03 30 00",
    ball_in_court_id: input.ball_in_court_id ?? null,
    ball_in_court_name: input.ball_in_court_name ?? null,
    due_date: input.due_date ?? null,
    deleted_at: null,
    org_id: input.org_id,
    project_id: input.project_id,
    title: input.title,
  };
  submittals.push(row);
  kickField("submittals");
  return row;
}

export function assignSubmittal(
  id: string,
  patch: {
    ball_in_court_id?: string | null;
    ball_in_court_name?: string | null;
    due_date?: string | null;
  }
) {
  const s = submittals.find((x) => x.id === id && !x.deleted_at);
  if (!s) return null;
  if (patch.ball_in_court_id !== undefined) s.ball_in_court_id = patch.ball_in_court_id;
  if (patch.ball_in_court_name !== undefined)
    s.ball_in_court_name = patch.ball_in_court_name;
  if (patch.due_date !== undefined) s.due_date = patch.due_date;
  kickField("submittals");
  return s;
}
export function decideSubmittal(
  id: string,
  status: Submittal["status"]
) {
  const s = submittals.find((x) => x.id === id);
  if (!s) return null;
  s.status = status;
  return s;
}

export function listChangeOrders(projectId: string) {
  return changes.filter((c) => c.project_id === projectId && !c.deleted_at);
}
export function listAllChangeOrders() {
  return changes.filter((c) => !c.deleted_at);
}
export function getChangeOrder(id: string) {
  return changes.find((c) => c.id === id && !c.deleted_at) ?? null;
}
export function createChangeOrder(input: {
  org_id: string;
  project_id: string;
  title: string;
  amount_base: number;
  schedule_impact_days?: number;
  linked_rfi_id?: string | null;
  cost_code_id?: string | null;
  contract_id?: string | null;
  variation_kind?: string | null;
  instructed_at?: string | null;
  instructed_by_role_key?: string | null;
  numberPrefix?: string;
}) {
  const prefix = input.numberPrefix ?? (input.contract_id ? "VAR" : "CO");
  const row: ChangeOrder = {
    id: randomUUID(),
    number: `${prefix}-${String(nextSequence("field-control.change-order")).padStart(3, "0")}`,
    status: "pending",
    schedule_impact_days: input.schedule_impact_days ?? 0,
    linked_rfi_id: input.linked_rfi_id ?? null,
    cost_code_id: input.cost_code_id ?? null,
    deleted_at: null,
    org_id: input.org_id,
    project_id: input.project_id,
    title: input.title,
    amount_base: input.amount_base,
    contract_id: input.contract_id ?? null,
    variation_kind: input.variation_kind ?? null,
    instructed_at: input.instructed_at ?? null,
    instructed_by_role_key: input.instructed_by_role_key ?? null,
  };
  changes.push(row);
  kickField("change_orders");
  return row;
}
export function setChangeOrderCostCode(id: string, costCodeId: string | null) {
  const c = changes.find((x) => x.id === id);
  if (!c) return null;
  c.cost_code_id = costCodeId;
  return c;
}
export function decideChangeOrder(
  id: string,
  status: "approved" | "rejected" | "executed"
) {
  const c = changes.find((x) => x.id === id);
  if (!c) return null;
  c.status = status;
  return c;
}

export function listPunch(projectId: string) {
  return punch.filter((p) => p.project_id === projectId && !p.deleted_at);
}

export function listAllPunch() {
  return punch.filter((p) => !p.deleted_at);
}
export function getPunch(id: string) {
  return punch.find((p) => p.id === id && !p.deleted_at) ?? null;
}

export function createPunch(input: {
  org_id: string;
  project_id: string;
  title: string;
  location: string;
  created_by?: string | null;
}) {
  const row: PunchItem = {
    id: randomUUID(),
    status: "open",
    deleted_at: null,
    updated_at: new Date().toISOString(),
    ...input,
  };
  punch.push(row);
  kickField("punch_items");
  return row;
}
export function updatePunchStatus(id: string, status: PunchItem["status"]) {
  const p = punch.find((x) => x.id === id);
  if (!p) return null;
  p.status = status;
  p.updated_at = new Date().toISOString();
  kickField("punch_items");
  return p;
}

export function updatePunch(
  id: string,
  patch: { title?: string; location?: string }
) {
  const p = punch.find((x) => x.id === id && !x.deleted_at);
  if (!p) return null;
  if (patch.title !== undefined) p.title = patch.title.trim() || p.title;
  if (patch.location !== undefined)
    p.location = patch.location.trim() || p.location;
  p.updated_at = new Date().toISOString();
  kickField("punch_items");
  return p;
}

export function punchDeleteBlock(id: string): string | null {
  const p = getPunch(id);
  if (!p) return "Punch item not found.";
  const insp = inspections.find((i) => i.punch_id === id && !i.deleted_at);
  if (insp) {
    return `This punch item is linked to inspection “${insp.title}”.`;
  }
  if (!p.created_by) {
    return "This punch item was not created as a user row and cannot be deleted from here.";
  }
  return null;
}

export function advancePunchStatus(id: string) {
  const p = punch.find((x) => x.id === id);
  if (!p) return null;
  const next: Record<PunchItem["status"], PunchItem["status"]> = {
    open: "in_progress",
    in_progress: "ready_for_inspection",
    ready_for_inspection: "closed",
    closed: "closed",
  };
  p.status = next[p.status];
  p.updated_at = new Date().toISOString();
  kickField("punch_items");
  return p;
}

export function listInspections(projectId: string) {
  return inspections
    .filter((i) => i.project_id === projectId && !i.deleted_at)
    .map((i) => ({ ...i, items: i.items ?? [] }));
}

export function listAllInspections() {
  return inspections
    .filter((i) => !i.deleted_at)
    .map((i) => ({ ...i, items: i.items ?? [] }));
}

/** Any failed item fails the inspection; every item passing passes it; else the chosen result. */
export function inspectionResultFromItems(
  items: InspectionItemResult[],
  fallback: Inspection["result"]
): Inspection["result"] {
  if (items.some((i) => i.passed === false)) return "fail";
  const checked = items.filter((i) => i.passed !== null);
  if (checked.length > 0 && checked.length === items.length) return "pass";
  return fallback;
}

export function getInspection(id: string) {
  return inspections.find((i) => i.id === id && !i.deleted_at) ?? null;
}

export function createInspection(input: {
  org_id: string;
  project_id: string;
  title: string;
  result: Inspection["result"];
  template_id?: string | null;
  items?: InspectionItemResult[];
  created_by?: string | null;
}) {
  const items = input.items ?? [];
  const row: Inspection = {
    items,
    id: randomUUID(),
    inspected_at: new Date().toISOString(),
    deleted_at: null,
    template_id: input.template_id ?? null,
    punch_id: null,
    org_id: input.org_id,
    project_id: input.project_id,
    title: input.title,
    result: input.result,
    created_by: input.created_by ?? null,
  };
  if (row.result === "fail") {
    const failed = items.filter((i) => i.passed === false).map((i) => i.label);
    const punchItem = createPunch({
      org_id: row.org_id,
      project_id: row.project_id,
      title: `QA fail: ${row.title}${failed.length ? ` — ${failed.join(", ")}` : ""}`.slice(0, 200),
      location: "Inspection",
    });
    row.punch_id = punchItem.id;
  }
  inspections.push(row);
  kickField("inspections");
  return row;
}

export function listMeetings(projectId: string) {
  return meetings.filter((m) => m.project_id === projectId && !m.deleted_at);
}
export function createMeeting(input: {
  org_id: string;
  project_id: string;
  title: string;
  meeting_at: string;
  notes: string;
  action_item?: string | null;
  action_task_id?: string | null;
}) {
  const row: Meeting = {
    id: randomUUID(),
    deleted_at: null,
    action_item: input.action_item ?? null,
    action_task_id: input.action_task_id ?? null,
    org_id: input.org_id,
    project_id: input.project_id,
    title: input.title,
    meeting_at: input.meeting_at,
    notes: input.notes,
  };
  meetings.push(row);
  kickField("meetings");
  return row;
}

export function listAutomations() {
  return automations;
}
export function toggleAutomation(id: string) {
  const a = automations.find((x) => x.id === id);
  if (!a) return null;
  a.enabled = !a.enabled;
  return a;
}
export function createAutomation(input: Omit<Automation, "id">) {
  const row: Automation = { ...input, id: randomUUID() };
  automations.push(row);
  kickField("automations");
  return row;
}

export function listAutomationRuns() {
  return [...automationRuns].sort((a, b) => b.ran_at.localeCompare(a.ran_at));
}

export function runAutomation(id: string) {
  const a = automations.find((x) => x.id === id);
  if (!a || !a.enabled) return null;
  const run: AutomationRun = {
    id: randomUUID(),
    automation_id: a.id,
    ran_at: new Date().toISOString(),
    result: `Automation: ${a.name} as system actor`,
  };
  automationRuns.unshift(run);
  return { automation: a, run };
}

export function installRecipe(orgId: string, recipeId: string) {
  const recipe = AUTOMATION_RECIPES.find((r) => r.id === recipeId);
  if (!recipe) return null;
  return createAutomation({
    org_id: orgId,
    name: recipe.name,
    trigger: recipe.trigger,
    action: recipe.action,
    enabled: true,
    recipe: recipe.id,
  });
}

export function listPins(projectId: string) {
  return pins.filter((p) => p.project_id === projectId && !p.deleted_at);
}
export function addPin(input: Omit<DrawingPin, "id" | "deleted_at">) {
  const row: DrawingPin = { ...input, id: randomUUID(), deleted_at: null };
  pins.push(row);
  kickField("drawing_pins");
  return row;
}

type TrashKind =
  | "rfi"
  | "submittal"
  | "change_order"
  | "punch"
  | "inspection"
  | "meeting"
  | "document"
  | "pin";

type FieldRecord = {
  id: string;
  project_id: string;
  deleted_at: string | null;
};

function fieldCollections(): Record<string, FieldRecord[]> {
  return {
    rfi: rfis,
    submittal: submittals,
    change_order: changes,
    punch,
    inspection: inspections,
    meeting: meetings,
    pin: pins,
  };
}

export function getFieldRecord(kind: string, id: string): FieldRecord | null {
  const key = kind === "drawing_pin" ? "pin" : kind === "punch_item" ? "punch" : kind;
  return fieldCollections()[key]?.find((x) => x.id === id) ?? null;
}

export function softDelete(kind: TrashKind, id: string) {
  const row = getFieldRecord(kind, id);
  if (!row || row.deleted_at) return null;
  row.deleted_at = new Date().toISOString();
  kickField("rfis", "submittals", "change_orders", "punch_items", "inspections", "meetings", "drawing_pins");
  dismissLinkedNotices({ entityType: kind, entityId: id });
  return row;
}

export function listTrash(projectId: string) {
  return [
    ...rfis.filter((r) => r.project_id === projectId && r.deleted_at).map((r) => ({ kind: "rfi" as const, id: r.id, label: r.number, deleted_at: r.deleted_at! })),
    ...submittals.filter((r) => r.project_id === projectId && r.deleted_at).map((r) => ({ kind: "submittal" as const, id: r.id, label: r.number, deleted_at: r.deleted_at! })),
    ...changes.filter((r) => r.project_id === projectId && r.deleted_at).map((r) => ({ kind: "change_order" as const, id: r.id, label: r.number, deleted_at: r.deleted_at! })),
    ...punch.filter((r) => r.project_id === projectId && r.deleted_at).map((r) => ({ kind: "punch" as const, id: r.id, label: r.title, deleted_at: r.deleted_at! })),
    ...inspections.filter((r) => r.project_id === projectId && r.deleted_at).map((r) => ({ kind: "inspection" as const, id: r.id, label: r.title, deleted_at: r.deleted_at! })),
    ...meetings.filter((r) => r.project_id === projectId && r.deleted_at).map((r) => ({ kind: "meeting" as const, id: r.id, label: r.title, deleted_at: r.deleted_at! })),
    ...pins.filter((r) => r.project_id === projectId && r.deleted_at).map((r) => ({ kind: "pin" as const, id: r.id, label: r.note, deleted_at: r.deleted_at! })),
  ];
}

export function restoreTrash(kind: TrashKind, id: string) {
  const collections: Record<string, { id: string; deleted_at: string | null }[]> = {
    rfi: rfis,
    submittal: submittals,
    change_order: changes,
    punch,
    inspection: inspections,
    meeting: meetings,
    pin: pins,
  };
  const row = collections[kind]?.find((x) => x.id === id);
  if (!row) return null;
  row.deleted_at = null;
  return row;
}

export function ensureFieldControlSeed() {
  if (skipDemoSeed("demo.field-control")) return;
  if (rfis.length === 0) {
    createRfi({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      subject: "Pile length clarification",
      question: "Confirm embedment for piles P12–P18.",
    });
  }
  if (submittals.length === 0) {
    createSubmittal({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      title: "Rebar shop drawings — pier caps",
      spec_section: "03 20 00",
    });
  }
  if (changes.length === 0) {
    const rfi = rfis[0];
    createChangeOrder({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      title: "Extra pile embedment",
      amount_base: 85_000,
      schedule_impact_days: 5,
      linked_rfi_id: rfi?.id ?? null,
    });
  }
  if (punch.length === 0) {
    createPunch({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      title: "Touch-up paint on rail",
      location: "West berth",
    });
  }
  if (pins.length === 0) {
    addPin({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      document_id: null,
      x: 35,
      y: 42,
      note: "Punch: touch-up paint",
    });
  }
  markSeeded("demo.field-control");
}
