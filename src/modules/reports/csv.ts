import { toCsv } from "@/lib/html/escape";
import type { ReportCsvTable } from "@/modules/reports/coverage";
import type { ProjectReportData } from "@/modules/reports/types";

export type { ReportCsvTable };
export const REPORT_CSV_TABLES = [
  "tasks",
  "budget",
  "change_orders",
  "packages",
  "pos",
  "prs",
  "logs",
  "risks",
  "contract",
  "statements",
  "certificates",
  "variations",
  "eot",
  "securities",
  "claims",
  "interfaces",
  "overallocation",
  "people_workload",
  "completed_in_period",
  "taking_over",
  "deadlines",
  "pauses",
  "hours",
  "recurring",
  "episodes",
] as const satisfies readonly ReportCsvTable[];

const DEADLINE_STATE: Record<string, string> = {
  late: "Late",
  missed: "Missed",
  on: "On its deadline",
  early: "Before its deadline",
  met: "Met",
};

/** CSV for one report table, from the saved snapshot (amounts in TT$). */
export function reportTableCsv(d: ProjectReportData, table: ReportCsvTable): string {
  switch (table) {
    case "tasks":
      return toCsv(
        ["WBS", "Task", "Depth", "Start", "Finish", "Baseline start", "Baseline finish", "Status", "Progress %", "Critical", "At risk"],
        d.schedule.gantt.rows.map((r) => [
          r.wbs ?? "",
          r.title,
          r.depth,
          r.start,
          r.end,
          r.baseStart,
          r.baseEnd,
          r.status,
          r.progress,
          r.critical ? "yes" : "no",
          r.atRisk ? "yes" : "no",
        ])
      );
    case "budget": {
      const sched = d.cost.scheduleCost;
      return toCsv(
        [
          "Cost code",
          "Name",
          "Original",
          "Revised",
          "Committed",
          "Actual",
          "Forecast",
          "Available",
          "Budget line",
          ...(sched ? ["Schedule cost"] : []),
        ],
        d.cost.lines.map((l) => [
          l.code,
          l.name,
          l.original,
          l.revised,
          l.committed,
          l.actual,
          l.forecast,
          l.available,
          l.unbudgeted ? "missing" : "yes",
          ...(sched ? [sched.byCostCodeId[l.cost_code_id] ?? 0] : []),
        ])
      );
    }
    case "change_orders":
      return toCsv(
        ["Number", "Title", "Cost code", "Status", "Amount", "Schedule days"],
        d.cost.changeOrders.map((c) => [c.number, c.title, c.costCode, c.status, c.amount, c.scheduleDays])
      );
    case "packages": {
      const phaseIds = d.procurement.packages[0]?.phases.map((p) => p.id) ?? [];
      return toCsv(
        ["Package", "Method", "Status", "Linked task", ...phaseIds.map((p) => `Phase ${p} %`), "Current phase", "Overdue steps"],
        d.procurement.packages.map((p) => [
          p.title,
          p.method,
          p.status,
          p.task,
          ...p.phases.map((ph) => (ph.total ? ph.pct : "n/a")),
          p.currentPhase,
          p.overdueSteps,
        ])
      );
    }
    case "pos":
      return toCsv(
        ["PO", "Supplier", "Status", "Expected delivery", "Value"],
        d.procurement.pos.map((p) => [p.number, p.supplier, p.status, p.expected, p.total])
      );
    case "prs":
      return toCsv(
        ["Request", "Status", "Created"],
        (d.procurement.prs ?? []).map((p) => [p.title, p.status, p.created])
      );
    case "logs":
      return toCsv(
        ["Date", "Weather", "Temp C", "Wind km/h", "Workforce", "Photos", "Summary"],
        d.field.logs.map((l) => [
          l.date,
          l.weather,
          l.temperatureC,
          l.windKmh,
          l.workforce,
          l.photoCount ?? 0,
          l.summary,
        ])
      );
    case "risks":
      return toCsv(
        ["Type", "Severity", "Area", "Item", "Detail"],
        [
          ...d.risks.map((r) => ["Risk", r.severity, r.category, r.title, r.detail]),
          ...d.actionItems.map((a) => [
            "Action item",
            a.open ? "open" : "closed",
            a.meeting,
            a.item,
            a.task ? `${a.task} (${a.taskStatus})` : "",
          ]),
        ]
      );
    case "contract": {
      const c = d.contract;
      if (!c) return toCsv(["Contract"], [["No FIDIC contract"]]);
      return toCsv(
        ["Item", "Value"],
        [
          ["Our side", c.ourSide],
          ["Reference", c.reference],
          ["Title", c.title ?? ""],
          ["Claims at time-bar risk", c.claimsAtRisk],
          ["Variations pending amount", c.variationsPending],
          ["Variations approved amount", c.variationsApproved ?? ""],
          ["Certified", c.certified],
          ["Paid", c.paid],
          ["Unpaid certified", c.unpaidCertified ?? ""],
          ["Retention held", c.retentionHeld],
          ["EOT days granted", c.eotDaysGranted],
          ["Current completion", c.currentCompletion ?? ""],
          ...c.deadlinesDue14.map((x) => [
            x.ruleKey,
            `${x.due} · ${x.ours ? "ours" : "theirs"} · ${x.consequence ?? ""}`,
          ]),
        ]
      );
    }
    case "statements":
      return toCsv(
        ["Number", "Kind", "Period", "Period end", "Amount", "Retention", "Status", "Submitted"],
        (d.contract?.statements ?? []).map((s) => [
          s.number,
          s.kind ?? "",
          s.period,
          s.periodEnd ?? "",
          s.amount,
          s.retention,
          s.status,
          s.submitted ?? "",
        ])
      );
    case "certificates":
      return toCsv(
        [
          "Number",
          "Kind",
          "Statement",
          "Certified",
          "Retention",
          "Advance recovery",
          "Delay damages",
          "Net",
          "Pay due",
          "Paid",
          "Status",
        ],
        (d.contract?.certificates ?? []).map((c) => [
          c.number,
          c.kind,
          c.statementNumber ?? "",
          c.amountCertified,
          c.retention,
          c.advanceRecovery,
          c.delayDamages,
          c.net,
          c.payDue ?? "",
          c.paidAmount ?? "",
          c.status,
        ])
      );
    case "variations":
      return toCsv(
        ["Number", "Title", "Kind", "Amount", "Days", "Instructed", "Status", "Cost code"],
        (d.contract?.variations ?? []).map((v) => [
          v.number,
          v.title,
          v.kind ?? "",
          v.amount,
          v.scheduleDays,
          v.instructedAt ?? "",
          v.status,
          v.costCode ?? "",
        ])
      );
    case "eot":
      return toCsv(
        ["Number", "Days granted", "New completion", "Approved", "Notes"],
        (d.contract?.eot ?? []).map((r) => [r.number, r.daysGranted, r.newCompletion, r.approvedAt, r.notes ?? ""])
      );
    case "securities":
      return toCsv(
        ["Kind", "Issuer", "Amount", "Issued", "Expires", "Days to expiry", "Status"],
        (d.contract?.securities ?? []).map((s) => [
          s.kind,
          s.issuer,
          s.amount,
          s.issuedAt ?? "",
          s.expiresAt ?? "",
          s.daysToExpiry ?? "",
          s.status,
        ])
      );
    case "claims":
      return toCsv(
        ["Number", "Claimant", "Kind", "Summary", "Aware", "Status", "Claimed amount", "Claimed days"],
        (d.contract?.claims ?? []).map((c) => [
          c.number,
          c.claimant,
          c.kind,
          c.summary,
          c.awareDate,
          c.status,
          c.claimedAmount ?? "",
          c.claimedDays ?? "",
        ])
      );
    case "interfaces":
      return toCsv(
        [
          "Master",
          "Predecessor project",
          "Predecessor",
          "Link",
          "Successor project",
          "Successor",
          "Overlay start",
          "Overlay finish",
        ],
        (d.schedule.interfaces ?? []).map((l) => [
          l.masterName,
          l.predProject,
          l.predTitle,
          l.label,
          l.succProject,
          l.succTitle,
          l.overlayStart ?? "",
          l.overlayFinish ?? "",
        ])
      );
    case "overallocation":
      return toCsv(
        ["Resource", "Date", "Units", "Max"],
        (d.schedule.overallocation ?? []).map((c) => [
          c.resourceName,
          c.date,
          c.units,
          c.maxUnits,
        ])
      );
    case "people_workload":
      return toCsv(
        ["Person", "Load hours", "Capacity hours", "Load %", "Band", "Tasks"],
        (d.schedule.peopleWorkload ?? []).map((p) => [
          p.personName,
          p.loadHours,
          p.capacityHours ?? "",
          p.pct ?? "",
          p.band,
          p.taskCount,
        ])
      );
    case "completed_in_period":
      return toCsv(
        ["WBS", "Task", "Completed on", "Status", "Start", "Finish", "Progress %"],
        (d.schedule.completedInPeriod ?? []).map((t) => [
          t.wbs ?? "",
          t.title,
          t.completedOn,
          t.status,
          t.start,
          t.end,
          t.progress,
        ])
      );
    case "taking_over":
      return toCsv(
        ["Kind", "Number / status", "Start", "End", "Notes"],
        [
          ...(d.contract?.takingOver ?? []).map((e) => [
            "Taking-Over",
            `${e.number} · ${e.status}`,
            e.appliedAt ?? "",
            e.issuedAt ?? "",
            "",
          ]),
          ...(d.contract?.dnp ?? []).map((x) => [
            "DNP",
            x.status,
            x.start,
            x.expires,
            x.pcDue ? `PC due ${x.pcDue}` : "",
          ]),
        ]
      );
    case "episodes":
      return toCsv(
        ["WBS", "Task", "Assignee", "Health", "Since", "Back on track by", "Date moves", "At period end", "Ended", "Days past", "Notes in the period"],
        (d.episodes ?? []).map((e) => [
          e.wbs ?? "",
          e.title,
          e.assignee ?? "",
          e.level === "blocked" ? "Blocked" : "At risk",
          e.since,
          e.target ?? "",
          e.targetMoves,
          e.open ? "Open" : "Ended",
          e.closedOn ?? "",
          e.daysPast,
          e.entries.map((x) => `${x.date} ${x.by ?? ""}: ${x.note}`.trim()).join(" | "),
        ])
      );
    case "deadlines":
      return toCsv(
        ["WBS", "Task", "Deadline", "From", "Finish", "State", "Working days", "Critical", "How it stands"],
        (d.schedule.deadlines ?? []).map((x) => [
          x.wbs ?? "",
          x.title,
          x.deadline,
          x.source === "contract" ? "contract" : "task",
          x.finish ?? "",
          DEADLINE_STATE[x.state] ?? x.state,
          x.days,
          x.critical ? "yes" : "no",
          x.text,
        ])
      );
    case "recurring":
      return toCsv(
        ["WBS", "Recurring task", "Pattern", "Occurrences", "Done", "Due in period", "Done in period", "Overdue", "Overdue occurrences", "Next 3 weeks", "Next", "Next date"],
        (d.schedule.recurring ?? []).map((x) => [
          x.wbs ?? "",
          x.title,
          x.pattern,
          x.total,
          x.done,
          x.dueInPeriod,
          x.doneInPeriod,
          x.overdue,
          x.overdueTitles.join("; "),
          x.upcoming,
          x.next?.title ?? "",
          x.next?.date ?? "",
        ])
      );
    case "pauses":
      return toCsv(
        ["WBS", "Task", "Paused from", "Paused to", "Working days", "Why", "By", "When", "Task finish", "Critical"],
        (d.schedule.pauses ?? []).map((x) => [
          x.wbs ?? "",
          x.title,
          x.from,
          x.to,
          x.days,
          x.reason ?? "",
          x.byLevelling ? "levelling" : "planner",
          x.when,
          x.finish ?? "",
          x.critical ? "yes" : "no",
        ])
      );
    case "hours": {
      const h = d.schedule.hours;
      if (!h) return toCsv(["Resource", "Planned hours", "Actual hours", "Difference", "Planned cost", "Over-allocated days"], []);
      return toCsv(
        ["Resource", "Planned hours", "Actual hours", "Difference", "Planned cost", "Over-allocated days"],
        [
          ...h.rows.map((r) => [
            r.resourceName,
            r.plannedHours,
            r.actualHours,
            Math.round((r.actualHours - r.plannedHours) * 10) / 10,
            r.plannedCost,
            r.overDays,
          ]),
          ...(h.unmatchedActualHours > 0
            ? [["Booked under other names", "", h.unmatchedActualHours, "", "", ""]]
            : []),
        ]
      );
    }
  }
}
