import type { PermissionScope } from "@/lib/permissions";

export type CatalogueKey = {
  key: string;
  action: string;
  label: string;
};

export type CatalogueModule = {
  id: string;
  label: string;
  description: string;
  keys: CatalogueKey[];
};

function keys(
  module: string,
  rows: [action: string, label: string][]
): CatalogueKey[] {
  return rows.map(([action, label]) => ({
    key: `${module}.${action}`,
    action,
    label,
  }));
}

/** Grouped permission catalogue — drives the roles page collapsible modules. */
export const PERMISSION_CATALOGUE: CatalogueModule[] = [
  {
    id: "projects",
    label: "Projects",
    description: "List, create, settings, archive.",
    keys: keys("projects", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["export", "Export"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "tasks",
    label: "Tasks",
    description: "Task table, board, WBS, assignments.",
    keys: keys("tasks", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["approve", "Approve"],
      ["export", "Export"],
      ["manage", "Manage / override"],
    ]),
  },
  {
    id: "schedule",
    label: "Schedule",
    description: "Gantt, import, calendars, baselines.",
    keys: keys("schedule", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["import", "Import schedule"],
      ["export", "Export schedule"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "masters",
    label: "Master schedules",
    description: "Programme of programmes, member projects, interface links.",
    keys: keys("masters", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "what_if",
    label: "What-if",
    description: "Scenario overlay on the Gantt. Stored dates stay unchanged until promoted.",
    keys: keys("what_if", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["manage", "Promote / discard"],
    ]),
  },
  {
    id: "heatmap",
    label: "Resource heatmap",
    description: "Overallocation heatmap on project and master Gantt.",
    keys: keys("heatmap", [
      ["view", "View"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "complete",
    label: "Project complete",
    description: "Mark a project complete, generate the final report, FIDIC close-out.",
    keys: keys("complete", [
      ["view", "View gate"],
      ["manage", "Complete project"],
    ]),
  },
  {
    id: "directory",
    label: "Directory",
    description: "Companies, contacts, suppliers.",
    keys: keys("directory", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["manage", "Restore / manage"],
    ]),
  },
  {
    id: "procurement",
    label: "Procurement",
    description: "Packages, PRs, POs, deliveries, approvals.",
    keys: keys("procurement", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["approve", "Approve"],
      ["export", "Export"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "qty",
    label: "Quantities",
    description: "BoQ / quantity lines on packages, PRs, and POs.",
    keys: keys("qty", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["export", "Export"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "budget",
    label: "Budget",
    description: "Budget lines, original and forecast.",
    keys: keys("budget", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["export", "Export"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "cash_flow",
    label: "Cash flow & cost",
    description: "Posted cost, EVM, cash-flow figures.",
    keys: keys("cash_flow", [
      ["view", "View"],
      ["edit", "Post / edit cost"],
      ["export", "Export"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "documents",
    label: "Documents",
    description: "Project files and folders.",
    keys: keys("documents", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["approve", "Approve"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "drawings",
    label: "Drawings & markups",
    description: "Drawing sheets and field pins on Control → Markups.",
    keys: keys("drawings", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "field",
    label: "Field",
    description: "Inspections, photos, calendar, site mode hub.",
    keys: keys("field", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "diary",
    label: "Daily logs / diary",
    description: "Site diary: weather, workforce, narrative.",
    keys: keys("diary", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "mobile",
    label: "Mobile / Site Mode",
    description: "PWA, offline drafts, Site Mode photos, native-app stub.",
    keys: keys("mobile", [
      ["view", "Use Site Mode"],
      ["manage", "Manage PWA / devices"],
    ]),
  },
  {
    id: "rfis",
    label: "RFIs",
    description: "Requests for information on Control.",
    keys: keys("rfis", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["approve", "Answer / approve"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "submittals",
    label: "Submittals",
    description: "Shop drawings and product data on Control.",
    keys: keys("submittals", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["approve", "Decide"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "change_orders",
    label: "Change orders",
    description: "Variations on Control.",
    keys: keys("change_orders", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["approve", "Approve"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "punch",
    label: "Punch",
    description: "Snag / punch list on Control.",
    keys: keys("punch", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "meetings",
    label: "Meetings",
    description: "Site meetings on Control, and meeting notes beside Schedule, Tasks and Documents.",
    keys: keys("meetings", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "reports",
    label: "Reports",
    description: "Generate, regenerate, PDF, weekly send.",
    keys: keys("reports", [
      ["view", "View"],
      ["export", "Export / PDF"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "automations",
    label: "Automations",
    description: "Field recipes and runs on Control.",
    keys: keys("automations", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "contracts",
    label: "FIDIC / contracts",
    description: "Contract particulars, taking-over, print.",
    keys: keys("contracts", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["approve", "Approve"],
      ["export", "Export"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "claims",
    label: "Claims",
    description: "FIDIC claims register.",
    keys: keys("claims", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["approve", "Approve"],
      ["export", "Export"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "notices",
    label: "Notices",
    description: "Contract notices and time bars.",
    keys: keys("notices", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["approve", "Approve"],
      ["export", "Export"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "certificates",
    label: "Payments / IPC",
    description: "Interim certificates and retention.",
    keys: keys("certificates", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["approve", "Approve"],
      ["export", "Export"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "disputes",
    label: "Disputes",
    description: "DAAB / dispute register.",
    keys: keys("disputes", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["manage", "Manage"],
      ["export", "Export"],
    ]),
  },
  {
    id: "users",
    label: "Users",
    description: "Create people, roles on accounts, lock, delete.",
    keys: keys("users", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "roles",
    label: "Roles",
    description: "This page — names and permission matrix.",
    keys: keys("roles", [
      ["view", "View"],
      ["create", "Create"],
      ["edit", "Edit"],
      ["delete", "Delete"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "audit",
    label: "Audit",
    description: "Change log, login, export CSV.",
    keys: keys("audit", [
      ["view", "View"],
      ["export", "Export"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "settings",
    label: "Settings",
    description: "Organisation, security, workspace hub.",
    keys: keys("settings", [
      ["view", "View"],
      ["edit", "Edit"],
      ["manage", "Manage"],
    ]),
  },
  {
    id: "email_settings",
    label: "Email",
    description: "SMTP / Resend secrets.",
    keys: keys("email_settings", [["manage", "Manage"]]),
  },
  {
    id: "integrations",
    label: "Integrations",
    description: "Scale: API, webhooks, accounting, calendar.",
    keys: keys("integrations", [
      ["view", "View"],
      ["manage", "Manage"],
    ]),
  },
];

export function allPermissionKeys(): string[] {
  return PERMISSION_CATALOGUE.flatMap((m) => m.keys.map((k) => k.key));
}

export function moduleForPermissionKey(key: string): CatalogueModule | undefined {
  const id = key.split(".")[0];
  return PERMISSION_CATALOGUE.find((m) => m.id === id);
}

export const DEFAULT_SCOPE_BY_SYSTEM_KEY: Record<string, PermissionScope> = {
  Admin: "all",
  "Project Manager": "project",
  "Procurement Officer": "all",
  "Site Staff": "project",
  Viewer: "all",
};

/** Keys Admin must keep so the org cannot lock itself out. */
export const ADMIN_PROTECTED_KEYS = [
  "roles.view",
  "roles.edit",
  "roles.manage",
  "users.view",
  "users.manage",
] as const;
