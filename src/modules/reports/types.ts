import type { EarnedSchedule } from "@/lib/evm/earned-schedule";
import type {
  BudgetWarning,
  CostTrendPoint,
  LedgerLine,
} from "@/modules/budget/ledger";
import type { HealthKeyRag, SCurvePoint } from "@/lib/schedule/progress";
import type { EpisodeSnap } from "@/modules/tasks/episodes";

export type { EpisodeSnap };

/**
 * Snapshot of everything a project report shows. Stored as JSON on the
 * report run so a saved report re-renders exactly as generated.
 */
export type StatementSnap = {
  number: string;
  kind: string | null;
  period: string;
  periodEnd: string | null;
  amount: number;
  retention: number;
  status: string;
  submitted: string | null;
};

export type CertificateSnap = {
  number: string;
  kind: string;
  amountCertified: number;
  retention: number;
  advanceRecovery: number;
  delayDamages: number;
  net: number;
  payDue: string | null;
  paidAmount: number | null;
  paidAt: string | null;
  status: string;
  statementNumber: string | null;
};

export type VariationSnap = {
  number: string;
  title: string;
  kind: string | null;
  amount: number;
  scheduleDays: number;
  instructedAt: string | null;
  status: string;
  costCode: string | null;
};

export type EotSnap = {
  number: string;
  daysGranted: number;
  newCompletion: string;
  approvedAt: string;
  notes: string | null;
};

export type SecuritySnap = {
  kind: string;
  issuer: string;
  amount: number;
  issuedAt: string | null;
  expiresAt: string | null;
  daysToExpiry: number | null;
  status: string;
};

export type ClaimSnap = {
  number: string;
  claimant: string;
  kind: string;
  summary: string;
  awareDate: string;
  status: string;
  claimedAmount: number | null;
  claimedDays: number | null;
  agreedAmount: number | null;
  agreedDays: number | null;
};

export type ContractReportSnap = {
  ourSide: string;
  reference: string;
  title: string;
  currency: string;
  acceptedAmount: number;
  commencement: string | null;
  deadlinesDue14: {
    ruleKey: string;
    due: string;
    ours: boolean;
    consequence: string | null;
    /** What it is about ("VAR-001 Jetty fender upgrade"). Absent on older runs. */
    subject?: string | null;
    /** Contract side that must act ("contractor"). Absent on older runs. */
    side?: string | null;
    /** Person on the task made for it. Absent on older runs. */
    who?: string | null;
  }[];
  claimsAtRisk: number;
  variationsPending: number;
  variationsApproved: number;
  certified: number;
  paid: number;
  unpaidCertified: number;
  retentionHeld: number;
  eotDaysGranted: number;
  delayDamagesDeducted: number;
  currentCompletion: string | null;
  takingOver?: {
    number: string;
    status: string;
    appliedAt: string | null;
    issuedAt: string | null;
  }[];
  dnp?: {
    status: string;
    start: string;
    expires: string;
    durationDays: number;
    pcDue: string | null;
  }[];
  /** Live registers — omitted from the document when empty. */
  statements?: StatementSnap[];
  certificates?: CertificateSnap[];
  variations?: VariationSnap[];
  eot?: EotSnap[];
  securities?: SecuritySnap[];
  claims?: ClaimSnap[];
};

export type ProjectReportData = {
  version: 1 | 2 | 3;
  project: {
    id: string;
    code: string;
    name: string;
    description: string;
    status: string;
    start_date: string | null;
    end_date: string | null;
    client: string | null;
    manager: string | null;
    site_address?: string | null;
    site_lat?: number | null;
    site_lng?: number | null;
  };
  period: { from: string; to: string };
  /** Status date (America/Port_of_Spain calendar date). */
  asOf: string;
  generatedAt: string;
  generatedBy: string;
  /** This project's 1st, 2nd, 3rd … saved report. Absent on older runs. */
  reportNo?: number;
  /**
   * At risk / Blocked episodes that overlap the period (1.46.0), as they
   * stood at its end, with the notes dated inside it. Shown under
   * Assessment and notes. Absent on older runs.
   */
  episodes?: EpisodeSnap[];
  summary: {
    taskCount: number;
    pctComplete: number;
    plannedPct: number;
    svPts: number;
    svDays: number;
    spi: number;
    /** Planned %, variance and earned value are measured to this date (the project's status date, 1.35); null = the report's date. */
    progressAsOf?: string | null;
    cpi: number | null;
    bac: number;
    actual: number;
    /** actual ÷ revised budget, % (null when there is no budget). */
    budgetUsedPct: number | null;
    openIssues: {
      total: number;
      rfis: number;
      submittals: number;
      punch: number;
      changeOrders: number;
      overdueTasks: number;
    };
    health: HealthKeyRag;
    healthReasons: string[];
  };
  schedule: {
    baselineName: string | null;
    curve: SCurvePoint[];
    /** % complete recorded by earlier saved reports. */
    history: { date: string; pct: number }[];
    gantt: {
      from: string | null;
      to: string | null;
      rows: GanttRowSnap[];
      hiddenCount: number;
    };
    /**
     * The schedule in at most 12 rows for the report's time page: every task
     * of a small project, the top-level phases of a large one. Older runs
     * lack it.
     */
    outline?: { rows: GanttRowSnap[]; more: number };
    /** The last finish in the plan and the task that sets it. Older runs lack it. */
    planFinish?: { date: string; title: string } | null;
    milestones: {
      title: string;
      baselineDate: string | null;
      date: string | null;
      varianceDays: number | null;
      status: string;
    }[];
    overdue: TaskSnap[];
    /** Live task.at_risk. Absent on reports saved before the flag existed. */
    atRisk?: TaskSnap[];
    critical: TaskSnap[];
    lookahead: TaskSnap[];
    /** Cross-project master interfaces this project is on. Absent on older runs. */
    interfaces?: InterfaceSnap[];
    /** Overallocated resource-days vs max units. Display only — not levelling. */
    overallocation?: {
      resourceName: string;
      date: string;
      units: number;
      maxUnits: number;
    }[];
    /**
     * People workload for the report period (estimate_hours vs weekly capacity).
     * Distinct from MSP resource overallocation. Absent when empty / legacy runs.
     */
    peopleWorkload?: WorkloadPersonSnap[];
    /**
     * Tasks completed (done) or closed (cancelled) with completion date in the
     * report period. Complements look-ahead. Absent when empty / legacy runs.
     */
    completedInPeriod?: CompletedInPeriodSnap[];
    /**
     * Compact Insights throughput finish band (P50/P85). Absent when history
     * is insufficient or backlog is empty. Never raw status-event history.
     */
    finishBand?: FinishBandSnap | null;
    /** Active what-if overlay. Absent when none. Stored dates unchanged. */
    whatIf?: { name: string; count: number } | null;
    /**
     * Task deadlines (1.15): finishing after the deadline, due in the next
     * three weeks, or met / missed in the period. Absent on older runs.
     */
    deadlines?: DeadlineSnap[];
    /**
     * Split tasks (1.19): pauses in the period, under way, or in the next
     * three weeks, with why. Absent when none, and on older runs.
     */
    pauses?: PauseSnap[];
    /**
     * Hours by day (1.16) for the report period: planned hours from the
     * usage grid's spread and approved timesheet hours, per work resource.
     * Absent when no resource has hours in the period, and on older runs.
     */
    hours?: HoursInPeriodSnap | null;
    /**
     * Recurring tasks (1.18): each series with occurrences due in the
     * period, overdue, or coming up in the next three weeks. Absent when
     * there are none, and on older runs.
     */
    recurring?: RecurringSeriesSnap[];
    /**
     * Custom fields (1.22): project field values, and task fields with a
     * formula or indicators summarised by icon. Absent when there are
     * none, and on older runs.
     */
    customFields?: CustomFieldsSnap;
  };
  cost: {
    lines: LedgerLine[];
    totals: {
      original: number;
      revised: number;
      committed: number;
      actual: number;
      forecast: number;
    };
    warnings: BudgetWarning[];
    trend: CostTrendPoint[];
    /** Planned value curve (BAC × planned %) for the trend chart. */
    pvCurve: { date: string; pv: number }[];
    periodSpend: number;
    changeOrders: {
      number: string;
      title: string;
      status: string;
      amount: number;
      scheduleDays: number;
      costCode: string | null;
    }[];
    cashFlow?: {
      date: string;
      planned: number;
      committed: number;
      actual: number;
      /** Cost-loaded schedule (1.7.0+). */
      scheduled?: number;
    }[];
    /**
     * What the schedule's resources cost (1.7), per cost code id. Absent when
     * the schedule carries no cost, and on older runs.
     */
    scheduleCost?: {
      total: number;
      byCostCodeId: Record<string, number>;
      /** On cost codes that have no budget line. */
      noBudgetLine: number;
      /** On tasks and resources with no cost code. */
      uncoded: number;
    } | null;
    evm: {
      bac: number;
      pv: number;
      ev: number;
      ac: number;
      cv: number;
      sv: number;
      cpi: number;
      spi: number;
      eac: number;
      etc: number;
      vac: number;
      /** ES, AT and SPI(t); null when the plan has not started. Absent on older runs. */
      earned?: EarnedSchedule | null;
    };
  };
  procurement: {
    packages: {
      id: string;
      title: string;
      method: string;
      status: string;
      task: string | null;
      phases: {
        id: string;
        name: string;
        pct: number;
        status: string;
        done: number;
        total: number;
      }[];
      currentPhase: string | null;
      overdueSteps: number;
      nextStep: { label: string; plannedEnd: string | null } | null;
    }[];
    poStatus: { status: string; count: number; value: number }[];
    pos: {
      number: string;
      supplier: string;
      status: string;
      total: number;
      expected: string | null;
    }[];
    lateDeliveries: {
      po: string;
      supplier: string;
      expected: string;
      daysLate: number;
      status: string;
    }[];
    pendingApprovals: {
      po: string;
      amount: number;
      role: string;
      due: string;
      status: string;
    }[];
    prs?: { title: string; status: string; created: string }[];
  };
  field: {
    rfis: StatusCount[];
    submittals: StatusCount[];
    punch: StatusCount[];
    inspections: StatusCount[];
    openRfis: {
      number: string;
      subject: string;
      due: string | null;
      ballInCourt: string | null;
    }[];
    pendingSubmittals?: {
      number: string;
      title: string;
      due: string | null;
      ballInCourt: string | null;
    }[];
    logs: {
      date: string;
      weather: string;
      temperatureC: number | null;
      windKmh: number | null;
      workforce: number;
      summary: string;
      photoCount: number;
    }[];
    lastLogDate: string | null;
    /** Timesheets in the period (labour & plant). Absent on older runs. */
    labour?: {
      labourHours: number;
      overtimeHours: number;
      plantHours: number;
      cost: number;
      unpriced: number;
      entries: number;
      approved: number;
      peakHeadcount: number;
      byTrade: { trade: string; hours: number; cost: number }[];
    } | null;
    photos: {
      caption: string;
      takenAt: string;
      takenBy: string;
      url: string | null;
    }[];
    drawings?: {
      title: string;
      revision: string;
      superseded: string[];
      tasks: string[];
    }[];
    photosInPeriod: boolean;
    incidents?: {
      title: string;
      severity: string;
      status: string;
      reportedAt: string;
    }[];
  };
  risks: {
    severity: "high" | "medium" | "low";
    category: string;
    title: string;
    detail: string;
  }[];
  contract?: ContractReportSnap | null;
  actionItems: {
    meeting: string;
    date: string;
    item: string;
    task: string | null;
    taskStatus: string | null;
    open: boolean;
    /** "note": a checklist line in meeting notes (1.14). Older runs: meetings only. */
    source?: "meeting" | "note";
  }[];
};

export type StatusCount = { status: string; label: string; count: number };

export type InterfaceSnap = {
  masterName: string;
  type: string;
  lagDays: number;
  label: string;
  predProject: string;
  predTitle: string;
  succProject: string;
  succTitle: string;
  overlayStart: string | null;
  overlayFinish: string | null;
  thisSide: "pred" | "succ";
};

export type TaskSnap = {
  title: string;
  wbs?: string | null;
  start: string | null;
  end: string | null;
  status: string;
  progress: number;
  qtyPlanned?: number | null;
  qtyMeasured?: number | null;
  qtyUnit?: string | null;
  daysLate?: number;
  /** Current due − baseline due (days); legacy runs lack it. */
  varianceDays?: number | null;
  critical?: boolean;
  /** Live task.at_risk; legacy runs lack it. */
  atRisk?: boolean;
  assignee?: string | null;
  /** Made for a contract deadline: listed with the contract, not the site work. */
  contractTask?: boolean;
  /** Unfinished tasks this one follows (overdue tasks only). */
  waitingOn?: string[];
  /** How many unfinished tasks follow it, directly or not (overdue tasks only). */
  holdsUp?: number;
  /**
   * Why an at-risk task is flagged (1.11): the latest status pulse when it
   * agrees with the flag, else a late delivery. Older runs lack it.
   */
  risk?: {
    /** "Blocked", "At risk" or "Late delivery". */
    label: string;
    note: string | null;
    by: string | null;
    /** YYYY-MM-DD. */
    on: string | null;
  } | null;
};

/** A task's deadline and how its finish sits against it (1.15). */
export type DeadlineSnap = {
  title: string;
  wbs?: string | null;
  /** YYYY-MM-DD. */
  deadline: string;
  source: "task" | "contract";
  /** Planned finish, or the actual finish once done. */
  finish: string | null;
  state: "early" | "on" | "late" | "met" | "missed";
  /** Working days between finish and deadline (never negative). */
  days: number;
  /** "Finishes 3 working days after its deadline". */
  text: string;
  critical?: boolean;
};

/** A recurring task's occurrences against the report period (1.18). */
export type RecurringSeriesSnap = {
  title: string;
  wbs?: string | null;
  /** "Every week on Mon, 6 times". */
  pattern: string;
  /** Occurrences in the series (cancelled ones included). */
  total: number;
  done: number;
  /** Occurrences dated in the period (not cancelled), and how many are done. */
  dueInPeriod: number;
  doneInPeriod: number;
  /** Open occurrences whose finish is before the status date. */
  overdue: number;
  /** Their titles, oldest first (at most five). */
  overdueTitles: string[];
  /** Open occurrences starting in the next three weeks. */
  upcoming: number;
  /** The next open occurrence on or after the status date. */
  next: { title: string; date: string } | null;
};

/** One pause of a split task (1.19). */
export type PauseSnap = {
  title: string;
  wbs?: string | null;
  /** First and last working day of the pause (YYYY-MM-DD). */
  from: string;
  to: string;
  /** Working days the task is paused. */
  days: number;
  reason: string | null;
  /** Levelling paused it (else someone did, by hand or in Microsoft Project). */
  byLevelling: boolean;
  /** Past (before the report date), now (the report date is in it), coming. */
  when: "past" | "now" | "coming";
  /** The task's finish, after the pause. */
  finish: string | null;
  /** "Paused 12–14 Jan: Rain". */
  text: string;
  critical?: boolean;
};

/** Planned against actual hours for the report period (1.16). */
export type HoursInPeriodSnap = {
  from: string;
  to: string;
  /** Actual hours count only up to the day before this (the status date). */
  statusDate: string;
  rows: {
    resourceName: string;
    plannedHours: number;
    /** Approved timesheet hours matched to this resource by name. */
    actualHours: number;
    plannedCost: number;
    /** Days in the period where the resource is over-allocated. */
    overDays: number;
  }[];
  plannedHours: number;
  actualHours: number;
  /** Approved hours booked to tasks under a name no resource has. */
  unmatchedActualHours: number;
  plannedCost: number;
};

/** Assignee load vs capacity for the report period (live workload SoT). */
export type WorkloadPersonSnap = {
  personName: string;
  loadHours: number;
  capacityHours: number | null;
  pct: number | null;
  band: "under" | "ok" | "over" | "empty" | "uncapped";
  taskCount: number;
};

/** Task finished in the report period (done / cancelled). */
export type CompletedInPeriodSnap = TaskSnap & {
  /** Calendar date of completion/close (YYYY-MM-DD). */
  completedOn: string;
};

/** Compact Monte Carlo finish forecast from Insights throughput. */
export type FinishBandSnap = {
  remaining: number;
  p50Weeks: number;
  p85Weeks: number;
  p50Date: string;
  p85Date: string;
};

export type GanttRowSnap = {
  id: string;
  title: string;
  wbs?: string | null;
  depth: number;
  start: string | null;
  end: string | null;
  baseStart: string | null;
  baseEnd: string | null;
  status: string;
  progress: number;
  critical: boolean;
  atRisk?: boolean;
  summary: boolean;
  /** Marked as a milestone (a one-day task is not one, 1.57). */
  milestone: boolean;
};

/** A custom field value as the report shows it (1.22). */
export type FieldValueSnap = {
  text: string;
  /** Indicator icon id (lib/formula/indicators), or null. */
  icon: string | null;
  /** Why the formula failed (#ERROR), or null. */
  error: string | null;
};

export type CustomFieldsSnap = {
  project: { label: string; formula: string | null; value: FieldValueSnap }[];
  task: {
    label: string;
    formula: string | null;
    /** Work tasks per icon shown. */
    icons: { icon: string; label: string; count: number }[];
    /** Work tasks showing #ERROR. */
    errors: number;
    /** Work tasks with a value or icon. */
    withValue: number;
    /** Tasks showing the first rule's icon (the one that flags trouble). */
    flagged: {
      icon: string;
      tasks: { wbs: string | null; title: string; text: string }[];
      /** How many more are not listed. */
      more: number;
    } | null;
  }[];
};
