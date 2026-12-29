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
  | "taking_over"
  | "deadlines"
  | "pauses"
  | "hours"
  | "recurring"
  | "episodes";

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
    // At risk / Blocked episodes in the period (1.46.0), with their notes.
    tables: ["task_risk_episodes"],
    csv: "episodes",
    csvLabel: "At risk and blocked this period",
    always: true,
    relevant: () => true,
  },
  {
    block: "schedule",
    section: "schedule",
    title: "Schedule",
    tables: [
      "tasks",
      // Custom fields (1.22): field definitions are org-wide; values live on tasks and projects.
      "custom_field_defs",
      // Status pulses (1.11): why an at-risk task is flagged.
      "task_status_updates",
      // Recurring task patterns (1.18): their occurrences are tasks, reported as such.
      "task_recurrences",
      "schedule_baselines",
      "task_contract_links",
      "schedule_calendars",
      "schedule_resources",
      "schedule_resource_rates",
      "schedule_assignments",
      "schedule_assignment_days",
      "task_segments",
      "schedule_import_batches",
      "master_schedule_members",
      "master_interface_links",
      "schedule_scenarios",
      "schedule_scenario_dates",
      // Overtime a what-if draft proposes (1.21, Recover the finish): shown with the draft.
      "schedule_scenario_overtime",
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
      Boolean(d.schedule.whatIf?.count) ||
      (d.schedule.deadlines?.length ?? 0) > 0 ||
      (d.schedule.pauses?.length ?? 0) > 0 ||
      Boolean(d.schedule.hours) ||
      (d.schedule.recurring?.length ?? 0) > 0 ||
      Boolean(d.schedule.customFields),
  },
  {
    block: "cost",
    section: "cost",
    title: "Cost",
    tables: ["budget_lines", "cost_entries", "forecast_lines", "cost_codes"],
    csv: "budget",
    csvLabel: "Budget by cost code",
    relevant: (d) =>
      d.cost.lines.length > 0 ||
      d.cost.totals.revised > 0 ||
      d.cost.totals.actual > 0 ||
      (d.cost.scheduleCost?.total ?? 0) > 0,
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
    // Meeting notes (1.14): their checklist lines are action items.
    tables: ["meetings", "meeting_notes", "meeting_note_task_links"],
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
  {
    csv: "deadlines",
    csvLabel: "Deadlines",
    relevant: (d) => (d.schedule.deadlines?.length ?? 0) > 0,
  },
  {
    csv: "pauses",
    csvLabel: "Paused tasks",
    relevant: (d) => (d.schedule.pauses?.length ?? 0) > 0,
  },
  {
    csv: "hours",
    csvLabel: "Hours this period (planned vs actual)",
    relevant: (d) => Boolean(d.schedule.hours?.rows.length),
  },
  {
    csv: "recurring",
    csvLabel: "Recurring tasks",
    relevant: (d) => (d.schedule.recurring?.length ?? 0) > 0,
  },
];

/**
 * Project-scoped live tables that do not belong in a generated report
 * (ops, comms, files, report runs themselves).
 */
export const DEFERRED_PROJECT_TABLES = [
  "task_date_changes",
  "task_status_events",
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
    // The section is always there; its CSV only when it lists episodes.
    if (row.csv === "episodes" && !(d.episodes?.length ?? 0)) continue;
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

/**
 * What the generated report shows for each release, or why it shows
 * nothing. Every What's new entry from 1.5.0 on needs a row here
 * (coverage.test.ts fails otherwise), so a feature is never shipped without
 * someone deciding whether the report should carry it.
 *
 * Adding a release: say which report blocks now show it (and add the data
 * to build.ts, the block to report-document.tsx and, for a table, a CSV in
 * csv.ts), or give the reason it does not belong in a project report.
 */
export type ReleaseReporting =
  | { version: string; blocks: readonly ReportBlockId[]; shows: string }
  | { version: string; notReported: string };

export const RELEASE_REPORTING: readonly ReleaseReporting[] = [
  {
    version: "1.58.1",
    notReported: "How pages write dates and money, the Gantt's procurement progress (the report already had it right), and two page fixes. No new information.",
  },
  {
    version: "1.58.0",
    blocks: ["cover", "contract.deadlines", "schedule", "cost", "risks", "signoff"],
    shows: "The report itself: four pages (the answer and decisions, time, money and contract, risks and sign-off) worked out from the same snapshot, with every earlier list kept in the appendix.",
  },
  {
    version: "1.57.3",
    notReported: "Where a page sends people whose role can't open it. No new information.",
  },
  {
    version: "1.57.2",
    notReported: "Links that open the first time they are clicked. No new information.",
  },
  {
    version: "1.57.1",
    notReported: "How soon a save, a sign-out or a new file shows everywhere, and a second drag on the Gantt. No new information: a report reads the same saved data as before.",
  },
  {
    version: "1.57.0",
    blocks: ["schedule"],
    shows: "The Schedule block's Gantt marks critical tasks by Microsoft Project's rules, draws a summary from its first task to its last, and shows a diamond only for tasks marked as milestones. The other changes are to planning dialogs and link labels.",
  },
  {
    version: "1.56.0",
    notReported: "Layout and navigation only: Home, the project tabs, the schedule toolbar, the overview and the phone site update. A site update saves progress, photos and comments the way the task panel and Photos page already do, so the report shows the same as before.",
  },
  {
    version: "1.55.2",
    blocks: ["cost"],
    shows: "The Cost block's earned value figures add TCPI, SV, CV, ETC, SPI(t), Earned schedule, Time passed and SV(t). Reports made before it leave out the Earned Schedule figures. The daily trend is on the Cost page only: it starts empty, and a report shows one date.",
  },
  {
    version: "1.55.1",
    notReported: "Installation and opening the app only: a new install's administrator gets a random first password, and the plain address goes straight to Projects. Nothing in a project changes, so the report shows the same as before.",
  },
  {
    version: "1.55.0",
    blocks: ["cost", "contract.claims"],
    shows: "Costs posted from approved timesheets are in the cost figures, and the contract block's claims list shows the amounts and days claimed and agreed, which can now be entered. The other changes are to saving, access, purchasing screens and page layout.",
  },
  {
    version: "1.54.0",
    notReported: "Notifications only: task change notices to the project team, Since your last visit, and the digest email. No task data changes, so the report shows the same as before.",
  },
  {
    version: "1.53.0",
    notReported: "Installation only: Settings → Updates and the Install update button. Nothing in a project changes, so the report shows the same as before.",
  },
  {
    version: "1.52.0",
    notReported: "Installation only: a download that installs or upgrades the app, a default administrator on new installs, and sign-in by username. Nothing in a project changes, so the report shows the same as before.",
  },
  {
    version: "1.51.0",
    blocks: ["assessment", "schedule"],
    shows: "Overdue tasks in the assessment's counts and health and in the Schedule block's Overdue tasks list are counted against the planned finish (the baseline finish, else the task's finish), so a schedule update that moves work left no longer takes late tasks off them.",
  },
  {
    version: "1.50.0",
    notReported: "Schedule checks are on the Gantt (Check schedule) and in Import history (each update's review). The project report doesn't show them yet; every figure it shows is the same as before.",
  },
  {
    version: "1.49.0",
    notReported: "Schedule import only: Match pairs tasks by task ID, asks who keeps progress, keeps tasks made in the app, and numbers each update with its data date in Import history. The report shows the schedule the same way; an update's data date can move the project's status date, which the report already uses.",
  },
  {
    version: "1.48.0",
    notReported: "Speed and memory only: the Gantt's resource load arrives as weekly peaks, link checks and automatic scheduling run faster, Workload and Network update without reloading the page, and server workers hold less in memory. Every figure a report shows is the same as before.",
  },
  {
    version: "1.47.0",
    notReported: "Speed only: task lists, boards and task pickers draw, load and update faster, and the list and board gain a Find box. Nothing new for the report to show.",
  },
  {
    version: "1.46.1",
    notReported: "Task panel layout only (sections reordered, Request input moved to Activity), and .pmtu backups keep the At risk / Blocked timelines the report already lists since 1.46.0. Nothing new for the report to show.",
  },
  {
    version: "1.46.0",
    blocks: ["assessment"],
    shows: "Assessment and notes lists every task at risk or blocked during the period (since, back-on-track date and moves, how it stood at the period's end, the notes written in the period), with a narrative summary and an episodes CSV.",
  },
  {
    version: "1.45.2",
    notReported: "Buttons only: they no longer stay disabled while unrelated work on the page runs, and they count as unavailable until the page is ready to respond. Every date, link and figure a report shows is the same as before.",
  },
  {
    version: "1.45.1",
    notReported: "Speed and stability only: links no longer have the server prepare whole pages in advance, staying signed in no longer sends the page again, and the bar menu stays open while the page finishes loading. Every date, link and figure a report shows is the same as before.",
  },
  {
    version: "1.45.0",
    notReported: "Inactive tasks leave the numbers the report already shows (critical path, cost, load, % complete); the task itself still appears with its status. Nothing new to report.",
  },
  {
    version: "1.44.0",
    notReported: "About how the network diagram draws large schedules (grouped by summary task, only what is on screen). It shows the same dates, links and float the report already has; nothing new to report.",
  },
  {
    version: "1.43.0",
    notReported: "About how people sign in (Microsoft 365 or Google). Sign-ins, accounts created and roles changed from groups are in the sign-in and audit logs, which the Audit page already shows; nothing new to report.",
  },
  {
    version: "1.42.0",
    notReported: "About how levelling looks for over-allocations (hour by hour on part-day projects). The times it saves are ordinary task times with a reason, which the report already shows; nothing new to report.",
  },
  {
    version: "1.41.0",
    notReported: "About how levelling chooses and undoes its moves (priorities 0–1000, levelling order, Clear levelling). The dates it saves are ordinary task dates with a reason, which the report already shows; nothing new to report.",
  },
  {
    version: "1.40.0",
    blocks: ["schedule", "cost"],
    shows: "Over-allocation in the schedule block compares each day's load with the units the resource has that day (its availability periods), not one Max units for all time. Costs use the rate table chosen on each assignment (A to E).",
  },
  {
    version: "1.39.1",
    notReported: "Material costs are corrected where the report already shows cost; the usage views only got faster. Nothing new to report.",
  },
  {
    version: "1.39.0",
    notReported: "About ways to look at and export the schedule: ready-made Gantt reports and the table to Excel or CSV. They show figures the report already uses; nothing new to report.",
  },
  {
    version: "1.38.0",
    blocks: ["cost"],
    shows: "Earned value's planned cost and the baseline cost come from what the newest baseline kept when it was saved (from 1.38 on), not from its dates costed at today's rates; a baseline saved before keeps the old way.",
  },
  {
    version: "1.37.0",
    notReported: "About what the Gantt and its printout show: task fields as columns, filters with several conditions or highlighting, and Group by with totals. The figures they show are the ones the report already uses; nothing new to report.",
  },
  {
    version: "1.36.0",
    notReported: "A new way to state durations and lags (elapsed time, round the clock). It changes where the engines place tasks, and the reports show those dates and the critical path as for any other task; nothing new to report.",
  },
  {
    version: "1.35.0",
    blocks: ["schedule", "cost"],
    shows: "When the project has a status date, the planned %, schedule variance and earned value are measured to it rather than to the report's date, and the schedule variance says “to status date” with the date. Progress saved by Update Project shows in the task figures like any other progress.",
  },
  {
    version: "1.34.0",
    notReported: "About the Microsoft Project XML export only: each export is checked for what Project would refuse or change, and task calendars and the project calendar now arrive in Project as they are in EdgeProjects. The schedule the report describes is unchanged.",
  },
  {
    version: "1.33.0",
    notReported: "A new way to enter and edit tasks (the Gantt table as a grid, drag-to-link, paste, undo and redo). The tasks, dates and links it saves are the same records the reports already show, and date changes before the first baseline are logged with the reason “Changed before the first baseline”.",
  },
  {
    version: "1.32.1",
    notReported: "Speed only: the Gantt skips redrawing when a page refresh brings the same schedule, and the second screen is told its schedule is still current instead of fetching it again. Every date, link and figure a report shows is the same as before.",
  },
  {
    version: "1.32.0",
    blocks: ["schedule"],
    shows: "Critical tasks follow each task's own calendar: the report's critical list, the overdue critical count and the high severity of late critical tasks come from the Gantt's critical path, where tasks on 5-, 6- and 7-day calendars meet through real dates and float is counted on each task's calendar. The report now always names the same critical tasks as the Gantt and the project header.",
  },
  {
    version: "1.31.0",
    notReported: "How the Gantt is drawn and navigated on screen (the second-screen planning studio, zoom, row density, link views, the overview strip, search) and how the two windows share data. Dates, links, the critical path and baselines are unchanged, so the report's schedule block already shows everything these views show.",
  },
  {
    version: "1.30.1",
    notReported: "Speed only: schedule variance and the S-curve are worked out faster, the resource load is sent in a smaller form, and the Gantt draws less of the timeline at once. Every figure a report shows is the same as before.",
  },
  {
    version: "1.30.0",
    notReported:
      "Faster scheduling on long programmes: the same dates, floats, hours and costs, worked out faster. Nothing a report shows changes.",
  },
  {
    version: "1.27.0",
    notReported: "How schedule files are uploaded and imported (larger files, progress, cancel, all-or-nothing saves, duplicate and ZIP checks). The imported tasks show in the report like any others; the import mechanics are not project status.",
  },
  {
    version: "1.26.0",
    notReported: "Safe on the internet: emailed invite and reset links, customer-install setup, the boot guard, trusted-proxy client IPs and the contract registers download check. Accounts and security, not project status.",
  },
  {
    version: "1.25.0",
    blocks: ["schedule", "cost"],
    shows: "Part-day dates: a task with times counts only its own hours in hours this period, schedule cost and over-allocation (two 4 h jobs on one day are one full day), and on a report as of today planned % complete counts the hours worked so far. The dates automatic tasks move to with hour lags show in the schedule block like any other dates; report dates stay whole days.",
  },
  {
    version: "1.24.1",
    notReported: "Housekeeping: an admin check of the audit log's hash chain, Microsoft Project XML element order, and seed rows written to the audit log once. None of it is project status.",
  },
  {
    version: "1.24.0",
    blocks: ["schedule", "cost"],
    shows: "Calendar working times: hours this period, schedule cost and over-allocation count each day's own hours on calendars with working times (a half-day Friday is 4 h), so the report's figures match the usage grids. The calendars themselves are set up in Resources & calendars, not reported.",
  },
  {
    version: "1.23.0",
    blocks: ["schedule"],
    shows: "Automatic scheduling: the dates automatic tasks move to show in the schedule block like any other dates (slips against baseline, the critical path, the finish), and a Switch to automatic preview not yet applied shows as its what-if overlay.",
  },
  {
    version: "1.22.1",
    notReported: "Connection handling, not project data.",
  },
  {
    version: "1.22.0",
    blocks: ["schedule"],
    shows: "Custom fields: project field values with their indicator, and for each task field with a formula or indicators, how many tasks show each icon, how many show #ERROR, and the tasks showing the first rule's icon.",
  },
  {
    version: "1.21.0",
    blocks: ["schedule", "cost"],
    shows: "Overtime: hours this period and schedule cost include planned overtime at the overtime rate in force that day (1.5 × standard when none), over-allocation counts weeks over a resource's overtime cap, and a Recover the finish plan not yet applied shows as the what-if overlay “Recover the finish”.",
  },
  {
    version: "1.20.0",
    notReported: "How quickly comments, mentions and input requests reach people. That is delivery speed, not project status; the conversations stay on the task and in the Inbox.",
  },
  {
    version: "1.19.1",
    notReported: "Needs my input is each person's own to-do list, and the cost codes fix only changes who sees a form. Reports already list task deadlines (1.15.0).",
  },
  {
    version: "1.19.0",
    blocks: ["schedule", "cost"],
    shows: "Paused tasks: each pause of a split task in the period, under way or in the next three weeks, with its working days, why and whether levelling made it (CSV too); hours this period, overallocation and schedule cost put no hours in a pause.",
  },
  {
    version: "1.18.0",
    blocks: ["schedule"],
    shows: "Recurring tasks table: each series with its pattern, occurrences due and done in the period, overdue occurrences by name, and the next one; also as CSV. Occurrences are normal tasks, so they are in the other schedule tables too.",
  },
  {
    version: "1.17.0",
    blocks: ["schedule", "cost", "risks"],
    shows: "The report catch-up itself: deadlines, at-risk reasons, hours this period, schedule cost by code and meeting-note actions.",
  },
  {
    version: "1.16.0",
    blocks: ["schedule"],
    shows: "Hours this period: planned hours by day (contours and typed hours) against approved timesheet hours, per resource; overallocation reads the same hours.",
  },
  {
    version: "1.15.0",
    blocks: ["schedule"],
    shows: "Deadlines table: finishing after the deadline, due in the next three weeks, met or missed in the period. Critical path counts negative float.",
  },
  {
    version: "1.14.0",
    blocks: ["risks"],
    shows: "Checklist lines in meeting notes are listed with the meeting action items, with the task they became.",
  },
  {
    version: "1.13.0",
    notReported: "Handover notes are messages between team members, and presence is who is looking right now. Neither is project status.",
  },
  {
    version: "1.12.0",
    blocks: ["schedule"],
    shows: "A blocking question posts a Blocked pulse, so the task is in At-risk tasks with the pulse's words. The questions themselves stay in the Inbox.",
  },
  {
    version: "1.11.0",
    blocks: ["schedule"],
    shows: "At-risk tasks say why: the latest status pulse (At risk or Blocked) with its note, or a late delivery.",
  },
  {
    version: "1.10.0",
    notReported: "How links are drawn on the Gantt. The report's tables and critical path already follow the links.",
  },
  {
    version: "1.9.0",
    notReported: "Look and feel only.",
  },
  {
    version: "1.8.1",
    blocks: ["schedule"],
    shows: "Critical path and float count constraint dates in working days, so the report's critical tasks match the Gantt.",
  },
  {
    version: "1.8.0",
    notReported: "Saved Gantt views and schedule printing are ways of looking at the schedule, not project data.",
  },
  {
    version: "1.7.0",
    blocks: ["cost"],
    shows: "Schedule cost column by cost code, the scheduled cost line on the cash flow, and earned value from the cost-loaded baseline.",
  },
  {
    version: "1.6.0",
    notReported: "Levelling moves dates; the report shows the dates it leaves and the overallocation that remains.",
  },
  {
    version: "1.5.0",
    blocks: ["schedule"],
    shows: "Resource overallocation from crews, hours and units on tasks.",
  },
];

/** Releases before this are covered by the report's original design. */
export const RELEASE_REPORTING_FROM = "1.5.0";
