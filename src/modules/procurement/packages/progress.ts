import {
  PROCUREMENT_PHASES,
  type PhaseId,
  type StepStatus,
} from "@/modules/procurement/packages/phases";

/** Share of a step counted as complete when it is in progress. */
export const IN_PROGRESS_CREDIT = 0.5;

const DAY_MS = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function asIsoDay(value: string | null | undefined): string | null {
  if (value == null) return null;
  const day = value.trim().slice(0, 10);
  return ISO_DAY.test(day) ? day : null;
}

/** Add N calendar days to an ISO date (N may be negative). */
export function addCalendarDaysIso(start: string, days: number): string {
  const day = asIsoDay(start) ?? start.slice(0, 10);
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Inclusive calendar-day span (same day = 1). 0 if missing or inverted. */
export function stepCalendarDays(
  start: string | null | undefined,
  end: string | null | undefined
): number {
  if (!start || !end) return 0;
  const a = Date.parse(`${start.slice(0, 10)}T12:00:00Z`);
  const b = Date.parse(`${end.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0;
  return Math.round((b - a) / DAY_MS) + 1;
}

export type StepDateSpan = {
  key: string;
  planned_start: string;
  planned_end: string;
};

/**
 * Chain steps from one start date using inclusive calendar-day durations.
 * Duration 0 (method gate) is the same day; the next step starts the following calendar day.
 */
export function chainPackageStepDates(
  startDate: string,
  steps: readonly { key: string; durationDays: number }[]
): StepDateSpan[] {
  const start = asIsoDay(startDate);
  if (!start) return [];
  let cursor = start;
  return steps.map((def) => {
    const planned_start = cursor;
    const planned_end =
      def.durationDays <= 0
        ? planned_start
        : addCalendarDaysIso(planned_start, def.durationDays - 1);
    cursor = addCalendarDaysIso(planned_end, 1);
    return { key: def.key, planned_start, planned_end };
  });
}

/** Default A–H tracker dates from one package start. */
export function defaultPackageStepDates(startDate: string): StepDateSpan[] {
  return chainPackageStepDates(
    startDate,
    PROCUREMENT_PHASES.flatMap((p) =>
      p.steps.map((s) => ({
        key: s.key,
        durationDays: s.defaultWorkingDays,
      }))
    )
  );
}

export type ProgressStep = {
  key: string;
  phase_id: string;
  status: StepStatus;
  planned_end: string | null;
};

export type PhaseProgress = {
  /** Steps marked Done. */
  done: number;
  /** Steps in progress. */
  inProgress: number;
  /** Steps that count toward the phase (everything except N/A). */
  total: number;
  /** 0–100. Done = 1, in progress = 0.5; a phase with no applicable steps is 100. */
  pct: number;
  status: StepStatus;
};

function credit(status: StepStatus) {
  if (status === "done") return 1;
  if (status === "in_progress") return IN_PROGRESS_CREDIT;
  return 0;
}

function pctOf(earned: number, total: number) {
  if (total === 0) return 100;
  return Math.round((earned / total) * 100);
}

export function stepsProgress(steps: readonly Pick<ProgressStep, "status">[]): PhaseProgress {
  const actionable = steps.filter((s) => s.status !== "na");
  const done = actionable.filter((s) => s.status === "done").length;
  const inProgress = actionable.filter((s) => s.status === "in_progress").length;
  const total = actionable.length;
  const earned = actionable.reduce((n, s) => n + credit(s.status), 0);

  let status: StepStatus = "not_started";
  if (steps.length > 0 && total === 0) status = "na";
  else if (total > 0 && done === total) status = "done";
  else if (inProgress > 0 || done > 0) status = "in_progress";

  return { done, inProgress, total, pct: pctOf(earned, total), status };
}

export function phaseStepsProgress(
  steps: readonly ProgressStep[],
  phaseId: PhaseId | string
) {
  return stepsProgress(steps.filter((s) => s.phase_id === phaseId));
}

export type PackageKpis = {
  /** 0–100 across every applicable step of the package(s). */
  overallPct: number;
  stepsDone: number;
  stepsInProgress: number;
  stepsTotal: number;
  stepsNotStarted: number;
  phasesComplete: number;
  phasesTotal: number;
  /** Open steps whose planned end is before `today` (YYYY-MM-DD). */
  overdueSteps: number;
  nextStep: { key: string; label: string; plannedEnd: string | null } | null;
};

export function packageKpis(
  steps: readonly ProgressStep[],
  today: string,
  labelOf: (key: string) => string = (k) => k
): PackageKpis {
  const overall = stepsProgress(steps);
  const phases = PROCUREMENT_PHASES.map((p) =>
    phaseStepsProgress(steps, p.id)
  );
  const open = steps.filter((s) => s.status !== "done" && s.status !== "na");
  const next = open[0] ?? null;
  return {
    overallPct: overall.pct,
    stepsDone: overall.done,
    stepsInProgress: overall.inProgress,
    stepsTotal: overall.total,
    stepsNotStarted: overall.total - overall.done - overall.inProgress,
    phasesComplete: phases.filter(
      (p) => p.status === "done" || p.status === "na"
    ).length,
    phasesTotal: PROCUREMENT_PHASES.length,
    overdueSteps: open.filter(
      (s) => s.planned_end != null && s.planned_end.slice(0, 10) < today
    ).length,
    nextStep: next
      ? {
          key: next.key,
          label: labelOf(next.key),
          plannedEnd: next.planned_end,
        }
      : null,
  };
}
