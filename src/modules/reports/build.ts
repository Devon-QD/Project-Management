import { listTimesheetEntries, timesheetTotals } from "@/modules/field/timesheets";
import fs from "node:fs";
import path from "node:path";

import {
  assessHealth,
  isoDay,
  overdueTasks,
  plannedPctAt,
  round1,
  sCurve,
  scheduleLeaves,
  scheduleVariance,
  tzDateIso,
  weightedPctComplete,
} from "@/lib/schedule/progress";
import { listLocalUsers } from "@/lib/auth/local-users";
import { formatIsoDate, formatMoney, shownStart } from "@/modules/reports/format";
import { mentionsToPlain } from "@/lib/mentions/tokens";
import { listCostEntries } from "@/modules/budget/cost-entries";
import { latestBaseline, projectEvm } from "@/modules/budget/evm";
import { hasOwnStatusDate, projectStatusDate } from "@/modules/schedule/part-day-server";
import { projectCashFlow } from "@/modules/budget/cash-flow";
import { costTrend, projectLedger } from "@/modules/budget/ledger";
import { getCostCode } from "@/modules/budget/store";
import { companyDisplayName } from "@/modules/directory/store";
import { listDailyLogs } from "@/modules/field/daily-logs";
import {
  listDocuments,
  listDocumentTaskLinks,
} from "@/modules/documents/store";
import { listPhotos } from "@/modules/field/photos";
import { getFileObject } from "@/lib/files/store";
import {
  listChangeOrders,
  listInspections,
  listMeetings,
  listPunch,
  listRfis,
  listSubmittals,
} from "@/modules/field-control/store";
import {
  allStepDefs,
  PROCUREMENT_PHASES,
} from "@/modules/procurement/packages/phases";
import {
  listPackages,
  phaseProgress,
} from "@/modules/procurement/packages/store";
import {
  listApprovals,
  listDeliveries,
  listPOs,
  listPRs,
} from "@/modules/procurement/store";
import { listIncidents, listPayApps } from "@/modules/scale/store";
import { procurementEnabled } from "@/modules/projects/procurement-module";
import { getProject, listProjectMembers } from "@/modules/projects/store";
import { buildGanttRows, dayToIso } from "@/modules/schedule/gantt-model";
import { lookaheadLeaves } from "@/modules/schedule/lookahead";
import { contractDeadlineDates } from "@/modules/schedule/deadlines";
import { computeInterfaceOverlay } from "@/modules/schedule/interface-links";
import { projectCriticalIds } from "@/modules/schedule/project-cpm";
import {
  getMaster,
  listInterfaceLinks,
  listInterfaceLinksForProject,
  tasksForMaster,
} from "@/modules/schedule/master-store";
import { resourceOverallocation } from "@/lib/schedule/overallocation";
import {
  getCalendar,
  listAssignments,
  listCalendars,
  listResources,
  overallocCalendars,
  taskWorkCalendar,
  withTypedDays,
  workCalendarOf,
} from "@/modules/schedule/import/store";
import {
  getDraftScenario,
  overlayForScenario,
} from "@/modules/schedule/scenario-store";
import { buildProjectInsights } from "@/modules/insights/build";
import {
  deadlineSnaps,
  hoursInPeriod,
  pauseSnaps,
  episodeSnaps,
  latestPulses,
  noteActionItems,
  recurringSnaps,
  riskOf,
  scheduleCostSnap,
} from "@/modules/reports/feature-snaps";
import { isAtRisk } from "@/modules/tasks/at-risk";
import { varianceDays } from "@/modules/tasks/overdue";
import {
  getTask,
  listProjectStatusEvents,
  listTasks,
  predecessorIds,
  type Task,
  type TaskStatusEvent,
} from "@/modules/tasks/store";
import {
  aggregateWorkload,
  buildWorkloadPeople,
  DEFAULT_HOURS_PER_DAY,
  type WorkloadTaskInput,
} from "@/modules/tasks/workload";
import type {
  CompletedInPeriodSnap,
  ContractReportSnap,
  FinishBandSnap,
  GanttRowSnap,
  ProjectReportData,
  StatusCount,
  TaskSnap,
  WorkloadPersonSnap,
} from "@/modules/reports/types";
import {
  addCalendarDays,
  calendarDaysBetween,
  todayIsoAst,
} from "@/modules/contracts/calendar";
import { contractExposure } from "@/modules/contracts/exposure";
import {
  certificateNetDue,
  getPrimaryContract,
  listCertificates,
  listClaims,
  listCompletionDates,
  listCompletionEvents,
  listDnps,
  listProjectDeadlines,
  listSecurities,
} from "@/modules/contracts/store";
import { ensureContractLibrary } from "@/modules/contracts/library";
import { customFieldsSnap } from "@/modules/custom-fields/report";
import { projectCalendarOf } from "@/lib/schedule/elapsed";
import { withSummaryDates } from "@/lib/schedule/summary-dates";

const GANTT_MAX_ROWS = 28;

const RFI_LABEL: Record<string, string> = {
  open: "Open",
  answered: "Answered",
  closed: "Closed",
};
const SUBMITTAL_LABEL: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted",
  under_review: "Under review",
  approved: "Approved",
  approved_as_noted: "Approved as noted",
  revise_resubmit: "Revise & resubmit",
  rejected: "Rejected",
};
const PUNCH_LABEL: Record<string, string> = {
  open: "Open",
  in_progress: "In progress",
  ready_for_inspection: "Ready for inspection",
  closed: "Closed",
};
const INSPECTION_LABEL: Record<string, string> = {
  pass: "Pass",
  fail: "Fail",
  pending: "Pending",
};

function counts(
  items: { status: string }[],
  labels: Record<string, string>
): StatusCount[] {
  return Object.entries(labels).map(([status, label]) => ({
    status,
    label,
    count: items.filter((i) => i.status === status).length,
  }));
}

function snap(t: Task, asOfDay: number, critical: Set<string>): TaskSnap {
  return {
    title: t.title,
    wbs: t.wbs_code ?? null,
    start: shownStart(t.start_date, t.end_date),
    end: t.end_date,
    status: t.status,
    progress: t.status === "done" ? 100 : t.progress,
    qtyPlanned: t.qty_planned ?? null,
    qtyMeasured: t.qty_measured ?? null,
    qtyUnit: t.qty_unit ?? null,
    daysLate:
      t.end_date &&
      t.status !== "done" &&
      t.status !== "na" &&
      t.status !== "cancelled" &&
      isoDay(t.end_date) < asOfDay
        ? asOfDay - isoDay(t.end_date)
        : undefined,
    varianceDays: varianceDays(t),
    critical: critical.has(t.id),
    atRisk: isAtRisk(t),
    assignee: t.assignee_name ?? null,
    ...(t.contract_deadline_id ? { contractTask: true } : {}),
  };
}

const OUTLINE_ROWS = 12;

/** Every task when they fit, else the first level that has more than one row. */
export function outlineRows(rows: GanttRowSnap[]) {
  const pick =
    rows.length <= OUTLINE_ROWS
      ? rows
      : (() => {
          for (let depth = 0; depth < 4; depth++) {
            const at = rows.filter((r) => r.depth === depth);
            if (at.length > 1) return at;
          }
          return rows;
        })();
  return { rows: pick.slice(0, OUTLINE_ROWS), more: Math.max(0, pick.length - OUTLINE_ROWS) };
}

/** What each overdue task waits on, and how much waits on it. */
function overdueSnaps(overdue: Task[], leaves: Task[], asOfDay: number, critical: Set<string>): TaskSnap[] {
  const open = new Map(
    leaves
      .filter((t) => !["done", "na", "cancelled"].includes(t.status) && t.progress < 100)
      .map((t) => [t.id, t])
  );
  const after = new Map<string, string[]>();
  for (const t of open.values()) {
    for (const id of predecessorIds(t)) {
      const list = after.get(id);
      if (list) list.push(t.id);
      else after.set(id, [t.id]);
    }
  }
  let walks = 0;
  return overdue.map((t) => {
    const waitingOn = predecessorIds(t).flatMap((id) => open.get(id)?.title ?? []);
    let holdsUp: number | undefined;
    // Only tasks that could start now are ever named; 50 walks is plenty.
    if (!waitingOn.length && walks++ < 50) {
      const seen = new Set<string>([t.id]);
      const queue = [t.id];
      while (queue.length) {
        for (const next of after.get(queue.pop()!) ?? []) {
          if (seen.has(next)) continue;
          seen.add(next);
          queue.push(next);
        }
      }
      holdsUp = seen.size - 1;
    }
    return { ...snap(t, asOfDay, critical), waitingOn, ...(holdsUp === undefined ? {} : { holdsUp }) };
  });
}

function inPeriod(date: string | null | undefined, from: string, to: string) {
  if (!date) return false;
  const d = date.slice(0, 10);
  return d >= from && d <= to;
}

/** Done / cancelled completion calendar date from live fields (not copied rows). */
export function taskCompletedOn(
  task: Pick<Task, "id" | "status" | "actual_finish" | "updated_at">,
  events: TaskStatusEvent[]
): string | null {
  if (task.status !== "done" && task.status !== "cancelled") return null;
  if (task.actual_finish) return task.actual_finish.slice(0, 10);
  let last: string | null = null;
  for (const e of events) {
    if (e.task_id !== task.id) continue;
    if (e.to_status !== task.status) continue;
    last = e.changed_at.slice(0, 10);
  }
  if (last) return last;
  return task.updated_at.slice(0, 10);
}

function peopleWorkloadForPeriod(input: {
  projectId: string;
  orgId: string;
  tasks: Task[];
  members: { user_id: string; user_name: string }[];
  from: string;
  to: string;
}): WorkloadPersonSnap[] {
  const users = listLocalUsers().filter((u) => u.org_id === input.orgId);
  const capacities = new Map<string, number | null | undefined>();
  for (const u of users) {
    capacities.set(u.id, u.weekly_capacity_hours ?? null);
  }
  const workloadTasks: WorkloadTaskInput[] = input.tasks
    .filter((t) => !t.deleted_at)
    .map((t) => ({
      id: t.id,
      title: t.title,
      assignee_id: t.assignee_id,
      assignee_name: t.assignee_name,
      start_date: t.start_date,
      end_date: t.end_date,
      estimate_hours: t.estimate_hours ?? null,
      status: t.status,
      inactive: t.inactive ?? null,
      calendar_id: t.calendar_id ?? null,
      wbs_code: t.wbs_code ?? null,
      at_risk: t.at_risk ?? null,
    }));
  const people = buildWorkloadPeople(input.members, workloadTasks, capacities);
  const calendars = listCalendars(input.projectId);
  const projectCal =
    projectCalendarOf(calendars);
  const defaultHpd = projectCal?.hours_per_day ?? DEFAULT_HOURS_PER_DAY;
  const capacityCalendar = projectCal ? workCalendarOf(projectCal) : null;
  const matrix = aggregateWorkload({
    tasks: workloadTasks,
    people,
    periods: [
      {
        id: "report",
        label: "Report period",
        start: input.from,
        end: input.to,
      },
    ],
    hoursPerDayFor: (task) => {
      if (task.calendar_id) {
        const row = getCalendar(task.calendar_id);
        if (row) return row.hours_per_day || DEFAULT_HOURS_PER_DAY;
      }
      return defaultHpd;
    },
    calendarFor: (task) =>
      taskWorkCalendar(input.projectId, task.calendar_id),
    capacityCalendar,
  });
  const periodId = "report";
  const rows: WorkloadPersonSnap[] = [];
  for (const person of matrix.people) {
    const cell = matrix.byKey.get(`${person.id}::${periodId}`);
    if (!cell || cell.loadHours <= 0) continue;
    rows.push({
      personName: person.name,
      loadHours: cell.loadHours,
      capacityHours: cell.capacityHours,
      pct: cell.pct,
      band: cell.band,
      taskCount: cell.tasks.length,
    });
  }
  rows.sort(
    (a, b) =>
      (b.pct ?? 0) - (a.pct ?? 0) ||
      b.loadHours - a.loadHours ||
      a.personName.localeCompare(b.personName)
  );
  return rows;
}

function completedInPeriodRows(
  tasks: Task[],
  events: TaskStatusEvent[],
  from: string,
  to: string,
  asOfDay: number,
  critical: Set<string>
): CompletedInPeriodSnap[] {
  const live = tasks.filter((t) => !t.deleted_at);
  const parents = new Set(
    live.map((t) => t.parent_id).filter((id): id is string => Boolean(id))
  );
  const rows: CompletedInPeriodSnap[] = [];
  for (const t of live) {
    if (parents.has(t.id)) continue;
    if (t.status !== "done" && t.status !== "cancelled") continue;
    const completedOn = taskCompletedOn(t, events);
    if (!completedOn || !inPeriod(completedOn, from, to)) continue;
    rows.push({ ...snap(t, asOfDay, critical), completedOn });
  }
  rows.sort(
    (a, b) =>
      a.completedOn.localeCompare(b.completedOn) ||
      a.title.localeCompare(b.title)
  );
  return rows;
}

function finishBandSnap(
  projectId: string,
  asOf: string,
  tasks: Task[],
  events: TaskStatusEvent[]
): FinishBandSnap | null {
  const insights = buildProjectInsights(projectId, {
    asOf,
    tasks,
    events,
  });
  if (!insights.historyOk || !insights.monteCarlo || insights.remaining <= 0) {
    return null;
  }
  const mc = insights.monteCarlo;
  return {
    remaining: insights.remaining,
    p50Weeks: mc.percentiles.p50,
    p85Weeks: mc.percentiles.p85,
    p50Date: mc.finishDates.p50,
    p85Date: mc.finishDates.p85,
  };
}

/** Only render photos whose URL is safe and resolvable; others show a tile. */
function photoUrl(url: string): string | null {
  const upload = url.match(/^\/api\/files\/([0-9a-f-]{36})$/);
  if (upload) return getFileObject(upload[1]!) ? url : null;
  if (/^https:\/\//.test(url) || /^data:image\/(png|jpe?g|webp|gif);/.test(url))
    return url;
  if (/^\/[\w\-./]+$/.test(url) && !url.includes("..")) {
    return fs.existsSync(path.join(process.cwd(), "public", url)) ? url : null;
  }
  return null;
}

/** Monday–Sunday week containing `date` (calendar dates). */
export function weekOf(date: string): { from: string; to: string } {
  const d = isoDay(date);
  // 1970-01-01 was a Thursday; Monday-based index.
  const mondayOffset = (((d + 3) % 7) + 7) % 7;
  const from = d - mondayOffset;
  return { from: dayToIso(from), to: dayToIso(from + 6) };
}

export function defaultPeriod(now = new Date()) {
  return weekOf(tzDateIso(now));
}

export function buildProjectReport(input: {
  projectId: string;
  period: { from: string; to: string };
  generatedBy: string;
  history?: { date: string; pct: number }[];
  now?: Date;
}): ProjectReportData {
  const now = input.now ?? new Date();
  const asOf = tzDateIso(now);
  const asOfDay = isoDay(asOf);
  const { from, to } = input.period;
  const project = getProject(input.projectId);
  if (!project) throw new Error("Project not found");
  const pid = project.id;

  const tasks = withSummaryDates(listTasks(pid));
  const leaves = scheduleLeaves(tasks);
  const baseline = latestBaseline(pid);
  const contractDeadlines = contractDeadlineDates(tasks);
  // The Gantt's critical path: each task on its own calendar (1.32.0).
  const critical = projectCriticalIds(tasks, contractDeadlines);
  // Progress is measured to the project's status date when it has one (1.35):
  // planned work after it would count as late though nobody has reported it yet.
  const progressAsOf = hasOwnStatusDate(pid) ? [asOf, projectStatusDate(pid)].sort()[0]! : asOf;
  const sv = scheduleVariance(tasks, { asOf: progressAsOf, baseline: baseline?.dates });
  const overdue = overdueTasks(tasks, asOf);
  const blocked = leaves.filter((t) => t.status === "blocked");
  const atRisk = leaves.filter((t) => isAtRisk(t));
  const ledger = projectLedger(pid);
  const evm = projectEvm(pid, progressAsOf);
  const hasCost = ledger.totals.revised > 0 || ledger.totals.actual > 0;
  const cpi = hasCost && evm.ac > 0 ? evm.cpi : null;
  const health = assessHealth({
    taskCount: leaves.length,
    spi: sv.spi,
    cpi,
    overdueCount: overdue.length,
    criticalOverdueCount: overdue.filter((t) => critical.has(t.id)).length,
    blockedCount: blocked.length,
    atRiskCount: atRisk.length,
  });

  const rfis = listRfis(pid);
  const submittals = listSubmittals(pid);
  const punch = listPunch(pid);
  const cos = listChangeOrders(pid);
  const openRfis = rfis.filter((r) => r.status === "open");
  const pendingSubmittals = submittals.filter((s) =>
    ["submitted", "under_review", "revise_resubmit"].includes(s.status)
  );
  const openPunch = punch.filter((p) => p.status !== "closed");
  const pendingCos = cos.filter(
    (c) => c.status === "pending" || c.status === "draft"
  );

  const members = listProjectMembers(pid);
  const manager =
    members.find((m) => m.project_role === "pm")?.user_name ?? null;

  // ---- schedule ----
  const curve = sCurve(tasks, {
    asOf,
    baseline: baseline?.dates,
    maxPoints: 40,
  });
  // Drawn from the dates the report prints; the critical path and the
  // percentages above keep the stored dates, as the Gantt does.
  const rows = buildGanttRows(
    tasks.map((t) => {
      const start = shownStart(t.start_date, t.end_date);
      return start === t.start_date ? t : { ...t, start_date: start, start_time: null, end_time: null };
    }),
    new Set()
  );
  const allRows: GanttRowSnap[] = rows.map((r) => {
    const b = baseline?.dates.get(r.task.id) ?? {
      start: r.task.baseline_start ?? null,
      end: r.task.baseline_due ?? null,
    };
    return {
      id: r.task.id,
      title: r.task.title,
      wbs: r.wbs,
      depth: r.depth,
      start: r.span ? dayToIso(r.span.start) : null,
      end: r.span ? dayToIso(r.span.end) : null,
      baseStart: b?.start ?? null,
      baseEnd: b?.end ?? null,
      status: r.task.status,
      progress: r.progress,
      critical: critical.has(r.task.id),
      atRisk: isAtRisk(r.task),
      summary: r.hasChildren,
      milestone: r.milestone,
    };
  });
  const ganttRows = allRows.slice(0, GANTT_MAX_ROWS);
  const contractTaskIds = new Set(tasks.filter((t) => t.contract_deadline_id).map((t) => t.id));
  const outline = outlineRows(allRows.filter((r) => !contractTaskIds.has(r.id)));
  const last = leaves
    .filter((t) => t.end_date)
    .reduce<Task | null>((a, t) => (!a || t.end_date! > a.end_date! ? t : a), null);
  const spans = rows.flatMap((r) => (r.span ? [r.span.start, r.span.end] : []));
  const milestones: ProjectReportData["schedule"]["milestones"] = rows
    .filter((r) => r.milestone)
    .map((r) => {
      const b = baseline?.dates.get(r.task.id);
      return {
        title: r.task.title,
        baselineDate: b?.end ?? null,
        date: r.task.end_date,
        varianceDays:
          b?.end && r.task.end_date
            ? isoDay(r.task.end_date) - isoDay(b.end)
            : null,
        status: r.task.status,
      };
    });
  if (project.end_date) {
    const finish = spans.length ? dayToIso(Math.max(...spans)) : null;
    milestones.push({
      title: "Project completion",
      baselineDate: project.end_date,
      date: finish,
      varianceDays: finish ? isoDay(finish) - isoDay(project.end_date) : null,
      status:
        health.health === "na"
          ? "—"
          : `${weightedPctComplete(tasks)}% complete`,
    });
  }
  const interfaceViews = listInterfaceLinksForProject(pid);
  const overlayById = new Map<string, { start: string; finish: string }>();
  const seenMasters = new Set<string>();
  for (const v of interfaceViews) {
    if (seenMasters.has(v.master_id)) continue;
    seenMasters.add(v.master_id);
    for (const o of computeInterfaceOverlay(
      tasksForMaster(v.master_id),
      listInterfaceLinks(v.master_id)
    )) {
      overlayById.set(o.id, { start: o.start, finish: o.finish });
    }
  }
  const interfaces = interfaceViews.map((v) => {
    const over = overlayById.get(v.succ_task_id);
    return {
      masterName: getMaster(v.master_id)?.name ?? "",
      type: v.type,
      lagDays: v.lag_days,
      label: v.label,
      predProject: v.pred.project_code,
      predTitle: v.pred.title,
      succProject: v.succ.project_code,
      succTitle: v.succ.title,
      overlayStart: over?.start ?? null,
      overlayFinish: over?.finish ?? null,
      thisSide: (v.succ.project_id === pid ? "succ" : "pred") as
        "pred" | "succ",
    };
  });

  const lookahead = lookaheadLeaves(tasks, asOf).sort((a, b) =>
    (a.start_date ?? a.end_date ?? "").localeCompare(
      b.start_date ?? b.end_date ?? ""
    )
  );

  const statusEvents = listProjectStatusEvents(pid);
  const peopleWorkload = peopleWorkloadForPeriod({
    projectId: pid,
    orgId: project.org_id,
    tasks,
    members,
    from,
    to,
  });
  const completedInPeriod = completedInPeriodRows(
    tasks,
    statusEvents,
    from,
    to,
    asOfDay,
    critical
  );
  const finishBand = finishBandSnap(pid, asOf, tasks, statusEvents);

  // ---- cost ----
  const pvCurve = curve.map((p) => ({
    date: p.date,
    pv:
      (ledger.totals.revised *
        plannedPctAt(tasks, isoDay(p.date), baseline?.dates)) /
      100,
  }));
  const periodSpend = listCostEntries(pid)
    .filter((e) => inPeriod(e.entry_date, from, to))
    .reduce((s, e) => s + e.amount_base, 0);

  // ---- procurement ----
  const projectRow = getProject(pid);
  const procurementModuleOn = procurementEnabled(projectRow);
  const steps = allStepDefs();
  const packages = procurementModuleOn
    ? listPackages(pid).map((pkg) => {
        const phases = PROCUREMENT_PHASES.map((ph) => {
          const p = phaseProgress(pkg, ph.id);
          return {
            id: ph.id,
            name: ph.name,
            pct: p.pct,
            status: p.status,
            done: p.done,
            total: p.total,
          };
        });
        const current =
          phases.find((p) => p.status !== "done" && p.total > 0) ?? null;
        const open = pkg.steps.filter(
          (s) => s.status !== "done" && s.status !== "na"
        );
        const next = open[0];
        return {
          id: pkg.id,
          title: pkg.title,
          method: pkg.method,
          status: pkg.status,
          task: pkg.task_id ? (getTask(pkg.task_id)?.title ?? null) : null,
          phases,
          currentPhase: current ? `${current.id} · ${current.name}` : null,
          overdueSteps: open.filter(
            (s) => s.planned_end && isoDay(s.planned_end) < asOfDay
          ).length,
          nextStep: next
            ? {
                label: steps.find((d) => d.key === next.key)?.label ?? next.key,
                plannedEnd: next.planned_end,
              }
            : null,
        };
      })
    : [];
  const pos = procurementModuleOn ? listPOs({ project_id: pid }) : [];
  const supplierName = (id: string) =>
    companyDisplayName(id) ?? "Unknown supplier";
  const poStatusOrder = [
    "draft",
    "pending_approval",
    "approved",
    "sent",
    "partially_received",
    "received",
    "rejected",
    "cancelled",
  ];
  const poStatus = poStatusOrder
    .map((status) => {
      const list = pos.filter((p) => p.status === status);
      return {
        status,
        count: list.length,
        value: list.reduce((s, p) => s + p.total_base, 0),
      };
    })
    .filter((r) => r.count > 0);
  const deliveries = procurementModuleOn ? listDeliveries(pid) : [];
  const lateDeliveries = deliveries
    .filter(
      (d) =>
        d.status === "late" ||
        (d.status !== "received" &&
          d.expected_date &&
          isoDay(d.expected_date) < asOfDay)
    )
    .map((d) => {
      const po = pos.find((p) => p.id === d.po_id);
      return {
        po: po?.number ?? "—",
        supplier: po ? supplierName(po.supplier_id) : "—",
        expected: d.expected_date,
        daysLate: Math.max(0, asOfDay - isoDay(d.expected_date)),
        status: d.status,
      };
    });
  const prs = procurementModuleOn
    ? listPRs(pid).map((p) => ({
        title: p.title,
        status: p.status,
        created: p.created_at,
      }))
    : [];
  const poIds = new Set(pos.map((p) => p.id));
  const pendingApprovals = procurementModuleOn
    ? listApprovals()
        .filter(
          (a) =>
            poIds.has(a.entity_id) &&
            (a.status === "pending" || a.status === "escalated")
        )
        .map((a) => ({
          po: pos.find((p) => p.id === a.entity_id)?.number ?? "—",
          amount: a.amount_base,
          role: a.assignee_role,
          due: a.due_at,
          status: a.status,
        }))
    : [];

  // ---- field ----
  const allLogs = listDailyLogs(pid);
  const photosAll = listPhotos(pid).sort((a, b) =>
    b.taken_at.localeCompare(a.taken_at)
  );
  const logs = allLogs
    .filter((l) => inPeriod(l.log_date, from, to))
    .map((l) => ({
      date: l.log_date,
      weather: l.weather,
      temperatureC: l.temperature_c,
      windKmh: l.wind_kmh ?? null,
      workforce: l.workforce,
      summary: mentionsToPlain(
        l.summary,
        (id) => listLocalUsers().find((u) => u.id === id)?.full_name
      ),
      photoCount: photosAll.filter(
        (p) =>
          p.daily_log_id === l.id ||
          (!p.daily_log_id && tzDateIso(p.taken_at) === l.log_date)
      ).length,
    }));
  const periodPhotos = photosAll.filter((p) =>
    inPeriod(tzDateIso(p.taken_at), from, to)
  );
  const photoSource = periodPhotos.length ? periodPhotos : photosAll;
  const photos = photoSource.slice(0, 8).map((p) => ({
    caption: p.caption,
    takenAt: p.taken_at,
    takenBy: p.taken_by,
    url: photoUrl(p.url),
  }));

  // ---- risks & actions ----
  const risks: ProjectReportData["risks"] = [];
  for (const t of overdue) {
    const late = asOfDay - isoDay(t.end_date!);
    risks.push({
      severity: critical.has(t.id) ? "high" : "medium",
      category: "Schedule",
      title: `${t.title} overdue`,
      detail: `${late} day(s) past planned finish ${formatIsoDate(t.end_date)}; ${t.progress}% done${critical.has(t.id) ? "; on the critical path" : ""}.`,
    });
  }
  for (const t of blocked) {
    risks.push({
      severity: "high",
      category: "Schedule",
      title: `${t.title} blocked`,
      detail: `Blocked at ${t.progress}%${t.assignee_name ? `; owner ${t.assignee_name}` : ""}.`,
    });
  }
  for (const t of atRisk) {
    if (
      overdue.some((o) => o.id === t.id) ||
      blocked.some((b) => b.id === t.id)
    )
      continue;
    risks.push({
      severity: "high",
      category: "Schedule",
      title: `${t.title} at risk`,
      detail: `Late delivery; dates and % unchanged${t.assignee_name ? `; owner ${t.assignee_name}` : ""}.`,
    });
  }
  for (const d of lateDeliveries) {
    risks.push({
      severity: "high",
      category: "Procurement",
      title: `Late delivery ${d.po}`,
      detail: `${d.supplier}; expected ${formatIsoDate(d.expected)} (${d.daysLate} day(s) late).`,
    });
  }
  for (const a of pendingApprovals) {
    risks.push({
      severity: a.status === "escalated" ? "high" : "medium",
      category: "Approvals",
      title: `${a.po} awaiting approval`,
      detail: `${a.role}; ${a.status === "escalated" ? "escalated" : `due ${formatIsoDate(tzDateIso(a.due))}`}.`,
    });
  }
  for (const c of pendingCos) {
    risks.push({
      severity: "medium",
      category: "Approvals",
      title: `${c.number} ${c.title} pending`,
      detail: `Change order awaiting decision; +${c.schedule_impact_days} day(s), ${formatMoney(c.amount_base)}.`,
    });
  }
  for (const s of pendingSubmittals) {
    risks.push({
      severity: s.status === "revise_resubmit" ? "medium" : "low",
      category: "Approvals",
      title: `${s.number} ${s.title}`,
      detail: `Submittal ${SUBMITTAL_LABEL[s.status]?.toLowerCase() ?? s.status}.`,
    });
  }
  for (const pkg of packages.filter((p) => p.overdueSteps > 0)) {
    risks.push({
      severity: "medium",
      category: "Procurement",
      title: `${pkg.title}: ${pkg.overdueSteps} step(s) past planned end`,
      detail: pkg.nextStep
        ? `Next: ${pkg.nextStep.label} (planned end ${pkg.nextStep.plannedEnd ? formatIsoDate(pkg.nextStep.plannedEnd) : "—"}).`
        : "",
    });
  }
  for (const w of ledger.warnings.filter((x) => x.severity === "warning")) {
    risks.push({
      severity: "medium",
      category: "Cost",
      title: "Budget warning",
      detail: w.message,
    });
  }
  if (openRfis.length) {
    risks.push({
      severity: "low",
      category: "Field",
      title: `${openRfis.length} open RFI(s)`,
      detail: openRfis.map((r) => r.number).join(", "),
    });
  }
  const contractSnap = snapContract(pid);
  if (contractSnap) {
    if (contractSnap.claimsAtRisk) {
      risks.push({
        severity: "high",
        category: "Contract",
        title: `${contractSnap.claimsAtRisk} claim(s) at time-bar risk`,
        detail: "Notice or particulars due within 14 days.",
      });
    }
    if (contractSnap.unpaidCertified > 0) {
      risks.push({
        severity: "high",
        category: "Contract",
        title: "Unpaid certified amount",
        detail: `${formatMoney(contractSnap.unpaidCertified)} certified and not yet paid.`,
      });
    }
    for (const sec of contractSnap.securities ?? []) {
      if (sec.status !== "active" || sec.daysToExpiry == null) continue;
      if (sec.daysToExpiry < 0) {
        risks.push({
          severity: "high",
          category: "Contract",
          title: `${sec.kind} security expired`,
          detail: `${sec.issuer}; expired ${formatIsoDate(sec.expiresAt)}.`,
        });
      } else if (sec.daysToExpiry <= 30) {
        risks.push({
          severity: "medium",
          category: "Contract",
          title: `${sec.kind} security expires in ${sec.daysToExpiry} day(s)`,
          detail: `${sec.issuer}; expires ${formatIsoDate(sec.expiresAt)}.`,
        });
      }
    }
    for (const cert of (contractSnap.certificates ?? []).filter(
      (c) => c.status === "draft"
    )) {
      risks.push({
        severity: "medium",
        category: "Contract",
        title: `${cert.number} awaiting certification`,
        detail: `Interim/statement net ${formatMoney(cert.net)}.`,
      });
    }
  }
  for (const inc of listIncidents(pid).filter((i) => i.status !== "closed")) {
    risks.push({
      severity:
        inc.severity === "critical" || inc.severity === "high"
          ? "high"
          : "medium",
      category: "Safety",
      title: inc.title,
      detail: `${inc.severity} · ${inc.status}.`,
    });
  }
  const rank = { high: 0, medium: 1, low: 2 } as const;
  risks.sort((a, b) => rank[a.severity] - rank[b.severity]);

  const meetingItems: ProjectReportData["actionItems"] = listMeetings(pid)
    .filter((m) => m.action_item)
    .map((m) => {
      const task = m.action_task_id ? getTask(m.action_task_id) : null;
      return {
        meeting: m.title,
        date: m.meeting_at,
        item: m.action_item!,
        task: task?.title ?? null,
        taskStatus: task?.status ?? null,
        open: task
          ? task.status !== "done" &&
            task.status !== "na" &&
            task.status !== "cancelled"
          : true,
        source: "meeting" as const,
      };
    });
  const actionItems = [...meetingItems, ...noteActionItems(pid, { from, to })]
    .sort(
      (a, b) => Number(b.open) - Number(a.open) || b.date.localeCompare(a.date)
    );

  const client = companyDisplayName(project.client_company_id);
  const user = listLocalUsers().find(
    (u) => u.id === input.generatedBy || u.email === input.generatedBy
  );

  return {
    version: 3,
    project: {
      id: pid,
      code: project.code,
      name: project.name,
      description: project.description,
      status: project.status,
      start_date: project.start_date,
      end_date: project.end_date,
      client,
      manager,
      site_address: project.site_address ?? null,
      site_lat: project.site_lat ?? null,
      site_lng: project.site_lng ?? null,
    },
    period: { from, to },
    asOf,
    generatedAt: now.toISOString(),
    generatedBy: user?.full_name ?? input.generatedBy,
    ...(() => {
      const episodes = episodeSnaps(pid, tasks, { from, to }, asOf);
      return episodes.length ? { episodes } : {};
    })(),
    summary: {
      taskCount: leaves.length,
      pctComplete: weightedPctComplete(tasks),
      plannedPct: sv.plannedPct,
      svPts: sv.svPts,
      svDays: sv.svDays,
      spi: round2(sv.spi),
      progressAsOf: progressAsOf === asOf ? null : progressAsOf,
      cpi: cpi == null ? null : round2(cpi),
      bac: ledger.totals.revised,
      actual: ledger.totals.actual,
      budgetUsedPct:
        ledger.totals.revised > 0
          ? round1((ledger.totals.actual / ledger.totals.revised) * 100)
          : null,
      openIssues: {
        total:
          openRfis.length +
          pendingSubmittals.length +
          openPunch.length +
          pendingCos.length +
          overdue.length,
        rfis: openRfis.length,
        submittals: pendingSubmittals.length,
        punch: openPunch.length,
        changeOrders: pendingCos.length,
        overdueTasks: overdue.length,
      },
      health: health.health,
      healthReasons: health.reasons,
    },
    schedule: {
      baselineName: baseline?.name ?? null,
      curve,
      history: (input.history ?? []).filter((h) => h.date < asOf).slice(-12),
      gantt: {
        from: spans.length ? dayToIso(Math.min(...spans)) : null,
        to: spans.length ? dayToIso(Math.max(...spans)) : null,
        rows: ganttRows,
        hiddenCount: Math.max(0, rows.length - GANTT_MAX_ROWS),
      },
      outline,
      planFinish: last ? { date: last.end_date!.slice(0, 10), title: last.title } : null,
      milestones,
      overdue: overdueSnaps(overdue, leaves, asOfDay, critical),
      atRisk: (() => {
        const pulses = latestPulses(pid);
        return atRisk.map((t) => ({
          ...snap(t, asOfDay, critical),
          risk: riskOf(t, pulses.get(t.id) ?? null),
        }));
      })(),
      critical: leaves
        .filter((t) => critical.has(t.id))
        .sort((a, b) => (a.start_date ?? "").localeCompare(b.start_date ?? ""))
        .map((t) => snap(t, asOfDay, critical)),
      lookahead: lookahead.map((t) => snap(t, asOfDay, critical)),
      interfaces,
      overallocation: resourceOverallocation({
        tasks,
        resources: listResources(pid),
        assignments: withTypedDays(listAssignments(pid), [pid]),
        calendars: overallocCalendars(),
      }).over.slice(0, 80).map((c) => ({
        resourceName: c.resourceName,
        date: c.date.slice(0, 10),
        units: c.units,
        maxUnits: c.maxUnits,
      })),
      peopleWorkload: peopleWorkload.length ? peopleWorkload : undefined,
      completedInPeriod: completedInPeriod.length
        ? completedInPeriod
        : undefined,
      finishBand,
      whatIf: (() => {
        const draft = getDraftScenario({
          org_id: project.org_id,
          project_id: pid,
        });
        if (!draft) return null;
        const count = overlayForScenario(draft.id).filter((o) => o.wouldMove)
          .length;
        if (!count) return null;
        return { name: draft.name, count };
      })(),
      deadlines: (() => {
        const list = deadlineSnaps({
          rows,
          contractDeadlines,
          critical,
          period: { from, to },
          asOf,
        });
        return list.length ? list : undefined;
      })(),
      pauses: (() => {
        const list = pauseSnaps({ projectId: pid, rows, critical, period: { from, to }, asOf });
        return list.length ? list : undefined;
      })(),
      hours: hoursInPeriod({ projectId: pid, tasks, period: { from, to }, asOf }),
      recurring: (() => {
        const list = recurringSnaps({ projectId: pid, tasks, period: { from, to }, asOf });
        return list.length ? list : undefined;
      })(),
      customFields: customFieldsSnap({ project, tasks, today: asOf, contractDeadlines }),
    },
    cost: {
      lines: ledger.lines,
      totals: ledger.totals,
      warnings: ledger.warnings,
      trend: costTrend(pid),
      pvCurve,
      periodSpend,
      cashFlow: projectCashFlow(pid, asOf),
      scheduleCost: scheduleCostSnap(pid, tasks, ledger.lines),
      changeOrders: cos.map((c) => {
        const cc = c.cost_code_id ? getCostCode(c.cost_code_id) : null;
        return {
          number: c.number,
          title: c.title,
          status: c.status,
          amount: c.amount_base,
          scheduleDays: c.schedule_impact_days,
          costCode: cc ? `${cc.code} ${cc.name}` : null,
        };
      }),
      evm: {
        bac: evm.bac,
        pv: evm.pv,
        ev: evm.ev,
        ac: evm.ac,
        cv: evm.cv,
        sv: evm.sv,
        cpi: evm.cpi,
        spi: evm.spi,
        eac: evm.eac,
        etc: evm.etc,
        vac: evm.vac,
        earned: evm.earned,
      },
    },
    procurement: {
      packages,
      poStatus,
      pos: pos.map((p) => ({
        number: p.number,
        supplier: supplierName(p.supplier_id),
        status: p.status,
        total: p.total_base,
        expected: p.expected_delivery,
      })),
      lateDeliveries,
      pendingApprovals,
      prs,
    },
    field: {
      rfis: counts(rfis, RFI_LABEL),
      submittals: counts(submittals, SUBMITTAL_LABEL),
      punch: counts(punch, PUNCH_LABEL),
      inspections: counts(
        listInspections(pid).map((i) => ({ status: i.result })),
        INSPECTION_LABEL
      ),
      openRfis: openRfis.map((r) => ({
        number: r.number,
        subject: r.subject,
        due: r.due_date ?? null,
        ballInCourt: r.ball_in_court_name ?? null,
      })),
      pendingSubmittals: pendingSubmittals.map((s) => ({
        number: s.number,
        title: s.title,
        due: s.due_date ?? null,
        ballInCourt: s.ball_in_court_name ?? null,
      })),
      logs,
      lastLogDate: allLogs[0]?.log_date ?? null,
      labour: (() => {
        const rows = listTimesheetEntries(pid, { from, to });
        if (!rows.length) return null;
        const t = timesheetTotals(rows);
        return {
          labourHours: t.labourHours,
          overtimeHours: t.overtimeHours,
          plantHours: t.equipmentHours,
          cost: t.cost,
          unpriced: t.unpriced,
          entries: rows.length,
          approved: rows.filter((r) => r.status === "approved").length,
          peakHeadcount: Math.max(0, ...Object.values(t.headcountByDay)),
          byTrade: t.byTrade.slice(0, 12),
        };
      })(),
      photos,
      photosInPeriod: periodPhotos.length > 0,
      drawings: listDocuments(pid)
        .filter((d) => /drawing|dwg|plan/i.test(d.doc_type || d.title))
        .map((d) => ({
          title: d.title,
          revision: d.current_revision,
          superseded: d.revisions
            .filter((r) => r.revision !== d.current_revision)
            .map((r) => r.revision),
          tasks: listDocumentTaskLinks(d.id)
            .map((l) => tasks.find((t) => t.id === l.task_id)?.title)
            .filter((x): x is string => Boolean(x)),
        })),
      incidents: listIncidents(pid).map((i) => ({
        title: i.title,
        severity: i.severity,
        status: i.status,
        reportedAt: i.reported_at,
      })),
    },
    risks,
    actionItems,
    contract: contractSnap,
  };
}

function snapContract(projectId: string): ContractReportSnap | null {
  ensureContractLibrary();
  const contract = getPrimaryContract(projectId);
  if (!contract) return null;
  const today = todayIsoAst();
  const horizon = addCalendarDays(today, 14);
  const taskByDeadline = new Map(
    listTasks(projectId)
      .filter((t) => t.contract_deadline_id && !t.deleted_at)
      .map((t) => [t.contract_deadline_id!, t])
  );
  const subjects = new Map<string, string>([
    ...listChangeOrders(projectId).map((c) => [c.id, `${c.number} ${c.title}`] as const),
    ...listPayApps(projectId).map((s) => [s.id, s.number] as const),
    ...listClaims(projectId, contract.id).map((c) => [c.id, `${c.number} ${c.event_summary}`] as const),
    ...listSecurities(projectId, contract.id).map(
      (s) => [s.id, s.issuer_name ?? companyDisplayName(s.issuer_company_id) ?? ""] as const
    ),
  ]);
  const deadlinesDue14 = listProjectDeadlines(projectId)
    .filter(
      (d) =>
        (d.status === "open" || d.status === "missed") && d.due_date <= horizon
    )
    .sort((a, b) => a.due_date.localeCompare(b.due_date))
    .slice(0, 8)
    .map((d) => ({
      ruleKey: d.rule_key,
      due: d.due_date,
      ours: d.is_ours,
      consequence: d.consequence ?? null,
      subject: subjects.get(d.source_id) || null,
      side: d.responsible_side ?? null,
      who: taskByDeadline.get(d.id)?.assignee_name ?? null,
    }));
  const money = contractExposure(projectId);
  const payApps = listPayApps(projectId).filter(
    (s) => !s.contract_id || s.contract_id === contract.id
  );
  const statements = [...payApps]
    .sort((a, b) =>
      (b.submitted_at ?? b.period).localeCompare(a.submitted_at ?? a.period)
    )
    .map((s) => ({
      number: s.number,
      kind: s.statement_kind ?? null,
      period: s.period,
      periodEnd: s.period_end ?? null,
      amount: s.amount_base,
      retention: s.retention_base,
      status: s.status,
      submitted: s.submitted_at ?? null,
    }));
  const certificates = listCertificates(projectId, contract.id)
    .sort((a, b) => a.number.localeCompare(b.number))
    .map((c) => {
      const stm = payApps.find((s) => s.id === c.statement_id);
      return {
        number: c.number,
        kind: c.kind,
        amountCertified: c.amount_certified_base,
        retention: c.retention_base,
        advanceRecovery: c.advance_recovery_base,
        delayDamages: c.delay_damages_base,
        net: certificateNetDue(c),
        payDue: c.pay_due_at ?? null,
        paidAmount: c.paid_amount_base ?? null,
        paidAt: c.paid_at ?? null,
        status: c.status,
        statementNumber: stm?.number ?? null,
      };
    });
  const variations = listChangeOrders(projectId)
    .filter((c) => !c.contract_id || c.contract_id === contract.id)
    .map((c) => {
      const cc = c.cost_code_id ? getCostCode(c.cost_code_id) : null;
      return {
        number: c.number,
        title: c.title,
        kind: c.variation_kind ?? null,
        amount: c.amount_base,
        scheduleDays: c.schedule_impact_days,
        instructedAt: c.instructed_at ?? null,
        status: c.status,
        costCode: cc ? `${cc.code} ${cc.name}` : null,
      };
    });
  const eot = listCompletionDates(contract.id).map((r) => ({
    number: r.number,
    daysGranted: r.days_granted,
    newCompletion: r.new_completion_date,
    approvedAt: r.approved_at,
    notes: r.notes ?? null,
  }));
  const securities = listSecurities(projectId, contract.id).map((s) => ({
    kind: s.kind,
    issuer: s.issuer_name ?? companyDisplayName(s.issuer_company_id) ?? "—",
    amount: s.amount,
    issuedAt: s.issued_at ?? null,
    expiresAt: s.expires_at ?? null,
    daysToExpiry: s.expires_at
      ? calendarDaysBetween(today, s.expires_at)
      : null,
    status: s.status,
  }));
  const claims = listClaims(projectId, contract.id).map((c) => ({
    number: c.number,
    claimant: c.claimant,
    kind: c.kind,
    summary: c.event_summary,
    awareDate: c.aware_date,
    status: c.status,
    claimedAmount: c.claimed_amount_base ?? null,
    claimedDays: c.claimed_days ?? null,
    agreedAmount: c.agreed_amount_base ?? null,
    agreedDays: c.agreed_days ?? null,
  }));
  return {
    ourSide: contract.our_side,
    reference: contract.reference,
    title: contract.title,
    currency: contract.currency ?? "TTD",
    acceptedAmount: contract.accepted_contract_amount ?? 0,
    commencement: contract.commencement_date ?? null,
    deadlinesDue14,
    claimsAtRisk: listProjectDeadlines(projectId).filter(
      (d) =>
        d.is_ours &&
        d.consequence === "time_bar" &&
        (d.status === "open" || d.status === "missed") &&
        calendarDaysBetween(today, d.due_date) <= 14
    ).length,
    variationsPending: money.variationsPending,
    variationsApproved: money.variationsApproved,
    certified: money.certified,
    paid: money.paid,
    unpaidCertified: money.unpaidCertified,
    retentionHeld: money.retentionHeld,
    eotDaysGranted: money.eotDaysGranted,
    delayDamagesDeducted: money.delayDamagesDeducted,
    currentCompletion: money.currentCompletion,
    takingOver: listCompletionEvents(projectId, contract.id).map((e) => ({
      number: e.number,
      status: e.status,
      appliedAt: e.applied_at,
      issuedAt: e.issued_at,
    })),
    dnp: listDnps(projectId, contract.id).map((d) => ({
      status: d.status,
      start: d.start_date,
      expires: d.expires_at,
      durationDays: d.duration_days,
      pcDue: d.performance_cert_due_at,
    })),
    statements,
    certificates,
    variations,
    eot,
    securities,
    claims,
  };
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
