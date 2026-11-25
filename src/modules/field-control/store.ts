import { randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";

export type Rfi = {
  id: string;
  org_id: string;
  project_id: string;
  number: string;
  subject: string;
  question: string;
  status: "open" | "answered" | "closed";
  answer: string | null;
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
  status: "draft" | "pending" | "approved" | "rejected" | "executed";
  deleted_at: string | null;
};

export type PunchItem = {
  id: string;
  org_id: string;
  project_id: string;
  title: string;
  location: string;
  status: "open" | "in_progress" | "ready_for_inspection" | "closed";
  deleted_at: string | null;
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
};

export const INSPECTION_TEMPLATES: InspectionTemplate[] = [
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
];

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

const rfis: Rfi[] = [];
const submittals: Submittal[] = [];
const changes: ChangeOrder[] = [];
const punch: PunchItem[] = [];
const inspections: Inspection[] = [];
const meetings: Meeting[] = [];
const automations: Automation[] = [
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
];
const automationRuns: AutomationRun[] = [];
const pins: DrawingPin[] = [];

let rfiN = 1;
let subN = 1;
let coN = 1;

export function listRfis(projectId: string) {
  return rfis.filter((r) => r.project_id === projectId && !r.deleted_at);
}
export function createRfi(input: {
  org_id: string;
  project_id: string;
  subject: string;
  question: string;
}) {
  const row: Rfi = {
    id: randomUUID(),
    number: `RFI-${String(rfiN++).padStart(3, "0")}`,
    status: "open",
    answer: null,
    deleted_at: null,
    ...input,
  };
  rfis.push(row);
  return row;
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
export function createSubmittal(input: {
  org_id: string;
  project_id: string;
  title: string;
  spec_section?: string;
}) {
  const row: Submittal = {
    id: randomUUID(),
    number: `SUB-${String(subN++).padStart(3, "0")}`,
    status: "submitted",
    spec_section: input.spec_section ?? "03 30 00",
    deleted_at: null,
    org_id: input.org_id,
    project_id: input.project_id,
    title: input.title,
  };
  submittals.push(row);
  return row;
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
export function createChangeOrder(input: {
  org_id: string;
  project_id: string;
  title: string;
  amount_base: number;
  schedule_impact_days?: number;
  linked_rfi_id?: string | null;
}) {
  const row: ChangeOrder = {
    id: randomUUID(),
    number: `CO-${String(coN++).padStart(3, "0")}`,
    status: "pending",
    schedule_impact_days: input.schedule_impact_days ?? 0,
    linked_rfi_id: input.linked_rfi_id ?? null,
    deleted_at: null,
    org_id: input.org_id,
    project_id: input.project_id,
    title: input.title,
    amount_base: input.amount_base,
  };
  changes.push(row);
  return row;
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
export function createPunch(input: {
  org_id: string;
  project_id: string;
  title: string;
  location: string;
}) {
  const row: PunchItem = {
    id: randomUUID(),
    status: "open",
    deleted_at: null,
    ...input,
  };
  punch.push(row);
  return row;
}
export function updatePunchStatus(id: string, status: PunchItem["status"]) {
  const p = punch.find((x) => x.id === id);
  if (!p) return null;
  p.status = status;
  return p;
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
  return p;
}

export function listInspections(projectId: string) {
  return inspections.filter((i) => i.project_id === projectId && !i.deleted_at);
}
export function createInspection(input: {
  org_id: string;
  project_id: string;
  title: string;
  result: Inspection["result"];
  template_id?: string | null;
}) {
  const row: Inspection = {
    id: randomUUID(),
    inspected_at: new Date().toISOString(),
    deleted_at: null,
    template_id: input.template_id ?? null,
    punch_id: null,
    org_id: input.org_id,
    project_id: input.project_id,
    title: input.title,
    result: input.result,
  };
  if (row.result === "fail") {
    const punchItem = createPunch({
      org_id: row.org_id,
      project_id: row.project_id,
      title: `QA fail: ${row.title}`,
      location: "Inspection",
    });
    row.punch_id = punchItem.id;
  }
  inspections.push(row);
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

export function softDelete(kind: TrashKind, id: string) {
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
  row.deleted_at = new Date().toISOString();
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
}
