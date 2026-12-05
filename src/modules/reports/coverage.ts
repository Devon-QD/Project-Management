import { ENTITY_SPECS } from "@/lib/persistence/schema";
import type { ProjectReportData } from "@/modules/reports/types";

/**
 * One report block sourced from live tables. Empty blocks are omitted
 * from the document, CSV picker and print layout.
 */
export type ReportBlockId =
  | "cover"
  | "contract.summary"
  | "contract.payments"
  | "contract.ipc"
  | "contract.variations"
  | "contract.eot"
  | "contract.securities"
  | "contract.claims"
  | "contract.deadlines"
  | "contract.takingOver"
  | "assessment"
  | "schedule"
  | "cost"
  | "procurement"
  | "field"
  | "risks"
  | "signoff";

export type ReportCsvTable =
  | "tasks"
  | "budget"
  | "change_orders"
  | "packages"
  | "pos"
  | "prs"
  | "logs"
  | "risks"
  | "contract"
  | "statements"
  | "certificates"
  | "variations"
  | "eot"
  | "securities"
  | "claims"
  | "interfaces"
  | "overallocation"
  | "people_workload"
  | "completed_in_period"
  | "taking_over";

export type CoverageRow = {
  block: ReportBlockId;
  /** Parent section heading; several FIDIC blocks share "Contract". */
  section: "cover" | "contract" | "assessment" | "schedule" | "cost" | "procurement" | "field" | "risks" | "signoff";
  title: string;
  tables: readonly string[];
  csv?: ReportCsvTable;
  csvLabel?: string;
  always?: boolean;
  relevant: (d: ProjectReportData) => boolean;
};

const len = (xs: unknown[] | null | undefined) => (xs ?? []).length;

export const REPORT_COVERAGE: CoverageRow[] = [
  {
    block: "cover",
    section: "cover",
    title: "Executive summary",
    tables: ["projects", "project_members"],
    always: true,
    relevant: () => true,
  },
  {
    block: "contract.summary",
    section: "contract",
    title: "Contract status",
    tables: ["project_contracts", "contract_disputes"],
    csv: "contract",
    csvLabel: "Contract summary",
    relevant: (d) => Boolean(d.contract),
  },
  {
    block: "contract.payments",
    section: "contract",
    title: "Statements",
    tables: ["payment_applications"],
    csv: "statements",
    csvLabel: "Statements",
    relevant: (d) => len(d.contract?.statements) > 0,
  },
  {
    block: "contract.ipc",
    section: "contract",
    title: "Payment certificates (IPC)",
    tables: ["contract_payment_certificates", "contract_payment_certificate_lines"],
    csv: "certificates",
    csvLabel: "Payment certificates (IPC)",
    relevant: (d) => len(d.contract?.certificates) > 0,
  },
  {
    block: "contract.variations",
    section: "contract",
    title: "Variations",
    tables: ["change_orders"],
    csv: "variations",
    csvLabel: "Variations",
    relevant: (d) => len(d.contract?.variations) > 0,
  },
  {
    block: "contract.eot",
    section: "contract",
    title: "Extensions of time",
    tables: ["contract_completion_dates"],
    csv: "eot",
    csvLabel: "Extensions of time",
    relevant: (d) => len(d.contract?.eot) > 0,
  },
  {
    block: "contract.securities",
    section: "contract",
    title: "Securities",
    tables: ["contract_securities"],
    csv: "securities",
    csvLabel: "Securities",
    relevant: (d) => len(d.contract?.securities) > 0,
  },
  {
    block: "contract.claims",
    section: "contract",
    title: "Claims",
    tables: ["contract_claims", "contract_notices"],
    csv: "claims",
    csvLabel: "Claims",
    relevant: (d) => len(d.contract?.claims) > 0,
  },
  {
    block: "contract.deadlines",
    section: "contract",
    title: "Deadlines (14 days)",
    tables: ["contract_deadlines"],
    relevant: (d) => len(d.contract?.deadlinesDue14) > 0,
  },
  {
    block: "contract.takingOver",
    section: "contract",
    title: "Taking-over and DNP",
    tables: ["contract_completion_events", "contract_dnps"],
    csv: "taking_over",
    csvLabel: "Taking-over and DNP",
    relevant: (d) =>
      len(d.contract?.takingOver) > 0 || len(d.contract?.dnp) > 0,
  },
  {
    block: "assessment",
    section: "assessment",
    title: "Assessment and notes",
    tables: [],
    always: true,
    relevant: () => true,
  },
  {
    block: "schedule",
    section: "schedule",
    title: "Schedule",
    tables: [
      "tasks",
      "schedule_baselines",
      "task_contract_links",
      "schedule_calendars",
      "schedule_resources",
      "schedule_resource_rates",
      "schedule_assignments",
      "schedule_assignment_days",
      "schedule_import_batches",
      "master_schedule_members",
      "master_interface_links",
      "schedule_scenarios",
      "schedule_scenario_dates",
    ],
    csv: "tasks",
    csvLabel: "Schedule (tasks)",
    relevant: (d) =>
      d.summary.taskCount > 0 ||
      d.schedule.gantt.rows.length > 0 ||
      (d.schedule.interfaces?.length ?? 0) > 0 ||
      (d.schedule.overallocation?.length ?? 0) > 0 ||
      (d.schedule.peopleWorkload?.length ?? 0) > 0 ||
      (d.schedule.completedInPeriod?.length ?? 0) > 0 ||
      Boolean(d.schedule.finishBand) ||
      Boolean(d.schedule.whatIf?.count),
  },
  {
    block: "cost",
    section: "cost",
    title: "Cost",
    tables: ["budget_lines", "cost_entries", "forecast_lines", "cost_codes"],
    csv: "budget",
    csvLabel: "Budget by cost code",
    relevant: (d) =>
      d.cost.lines.length > 0 || d.cost.totals.revised > 0 || d.cost.totals.actual > 0,
  },
  {
    block: "procurement",
    section: "procurement",
    title: "Procurement",
    tables: ["procurement_packages", "purchase_orders", "purchase_requests", "deliveries", "approvals"],
    csv: "packages",
    csvLabel: "Procurement packages A–H",
    relevant: (d) =>
      d.procurement.packages.length > 0 ||
      d.procurement.pos.length > 0 ||
      len(d.procurement.prs) > 0,
  },
  {
    block: "field",
    section: "field",
    title: "Field and quality",
    tables: [
      "rfis",
      "submittals",
      "punch_items",
      "inspections",
      "daily_logs",
      "timesheet_entries",
      "site_photos",
      "documents",
      "document_task_links",
      "safety_incidents",
    ],
    csv: "logs",
    csvLabel: "Site diary",
    relevant: (d) => {
      const f = d.field;
      const counted = [...f.rfis, ...f.submittals, ...f.punch, ...f.inspections].some((x) => x.count > 0);
      return (
        counted ||
        f.logs.length > 0 ||
        Boolean(f.labour?.entries) ||
        f.photos.length > 0 ||
        len(f.incidents) > 0 ||
        (f.drawings?.length ?? 0) > 0
      );
    },
  },
  {
    block: "risks",
    section: "risks",
    title: "Risks and actions",
    tables: ["meetings"],
    csv: "risks",
    csvLabel: "Risks & actions",
    relevant: (d) => d.risks.length > 0 || d.actionItems.length > 0,
  },
  {
    block: "signoff",
    section: "signoff",
    title: "Sign-off",
    tables: [],
    always: true,
    relevant: () => true,
  },
];

/** Extra CSV tables that share a parent section but are not the section’s primary export. */
export const EXTRA_CSV: { csv: ReportCsvTable; csvLabel: string; relevant: (d: ProjectReportData) => boolean }[] = [
  {
    csv: "change_orders",
    csvLabel: "Change orders",
    relevant: (d) => d.cost.changeOrders.length > 0 && !d.contract,
  },
  {
    csv: "pos",
    csvLabel: "Purchase orders",
    relevant: (d) => d.procurement.pos.length > 0,
  },
  {
    csv: "prs",
    csvLabel: "Purchase requests",
    relevant: (d) => len(d.procurement.prs) > 0,
  },
  {
    csv: "interfaces",
    csvLabel: "Interface links",
    relevant: (d) => (d.schedule.interfaces?.length ?? 0) > 0,
  },
  {
    csv: "overallocation",
    csvLabel: "Resource overallocation",
    relevant: (d) => (d.schedule.overallocation?.length ?? 0) > 0,
  },
  {
    csv: "people_workload",
    csvLabel: "People workload",
    relevant: (d) => (d.schedule.peopleWorkload?.length ?? 0) > 0,
  },
  {
    csv: "completed_in_period",
    csvLabel: "Completed / closed in period",
    relevant: (d) => (d.schedule.completedInPeriod?.length ?? 0) > 0,
  },
];

/**
 * Project-scoped live tables that do not belong in a generated report
 * (ops, comms, files, report runs themselves).
 */
export const DEFERRED_PROJECT_TABLES = [
  "task_date_changes",
  "task_status_events",
  // Status pulses are the drawer's narrative. The signal itself is
  // tasks.at_risk (kept in step with the latest pulse), which reports read.
  "task_status_updates",
  // Questions between people on a task (1.12.0). A blocker's signal is the
  // Blocked pulse and tasks.at_risk, which reports already read.
  "input_requests",
  "file_objects",
  "drawing_pins",
  "ai_summaries",
  "notifications",
  "mentions",
  "report_schedules",
  "report_runs",
  "offline_drafts",
  "import_jobs",
  // Saved Gantt layouts (filters, columns, zoom): how people look, not project data.
  "schedule_views",
  // Handover notes are messages between people on the team, and the reads
  // table only remembers who has seen them.
  "project_handover_notes",
  "project_handover_reads",
  // Meeting notes are working notes. What they decide becomes tasks
  // (Convert to task), and reports read the tasks.
  "meeting_notes",
  "meeting_note_task_links",
] as const;

export function includedBlocks(d: ProjectReportData): ReportBlockId[] {
  return REPORT_COVERAGE.filter((row) => row.always || row.relevant(d)).map((row) => row.block);
}

export function includedSections(d: ProjectReportData) {
  const seen = new Set<CoverageRow["section"]>();
  const out: CoverageRow["section"][] = [];
  for (const row of REPORT_COVERAGE) {
    if (!row.always && !row.relevant(d)) continue;
    if (seen.has(row.section)) continue;
    seen.add(row.section);
    out.push(row.section);
  }
  return out;
}

export function csvTablesFor(d: ProjectReportData): { key: ReportCsvTable; label: string }[] {
  const out: { key: ReportCsvTable; label: string }[] = [];
  const seen = new Set<string>();
  for (const row of REPORT_COVERAGE) {
    if (!row.csv || !row.csvLabel) continue;
    if (!row.relevant(d) && row.block !== "cost" && row.block !== "schedule") continue;
    if (!row.relevant(d)) continue;
    if (seen.has(row.csv)) continue;
    seen.add(row.csv);
    out.push({ key: row.csv, label: row.csvLabel });
  }
  for (const extra of EXTRA_CSV) {
    if (!extra.relevant(d) || seen.has(extra.csv)) continue;
    seen.add(extra.csv);
    out.push({ key: extra.csv, label: extra.csvLabel });
  }
  return out;
}

export function mappedProjectTables() {
  return new Set(REPORT_COVERAGE.flatMap((row) => [...row.tables]));
}

export function projectScopedTables() {
  return ENTITY_SPECS.filter((s) => s.projectField).map((s) => s.table);
}

export function coverageGaps() {
  const mapped = mappedProjectTables();
  const deferred = new Set<string>(DEFERRED_PROJECT_TABLES);
  return projectScopedTables().filter((t) => !mapped.has(t) && !deferred.has(t));
}
