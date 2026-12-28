import { differenceImpactOf } from "@/modules/schedule/import/differences";
import { computeCpm, dayDelta } from "@/lib/schedule/cpm";
import { scheduleCpmInput, type CpmSourceTask } from "@/lib/schedule/cpm-inputs";
import { toTimedWorkCalendar } from "@/lib/schedule/working-time";
import type { WorkCalendar } from "@/lib/working-days";
import { constraintFromMsp } from "@/modules/schedule/constraints";
import type {
  CanonicalCalendar,
  CanonicalSchedule,
  CanonicalTask,
  ImportPreviewStats,
  ImportValidationReport,
  UnsupportedField,
  ValidationIssue,
  ValidationSeverity,
} from "@/modules/schedule/import/types";
import { createCycleGuard } from "@/modules/tasks/dependencies";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Calendar YYYY-MM-DD only (no time). */
export function isValidIsoDate(value: string | null | undefined): boolean {
  if (value == null || value === "") return true;
  if (!ISO_DATE.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(t)) return false;
  return new Date(t).toISOString().slice(0, 10) === value;
}

/**
 * Unsupported rows are not all equal:
 * - warning: dropped schedule data or partial import (truncation) — ack required, apply allowed
 * - info: expected gaps for the format (CSV has no calendars) or leftover quirks lists
 * Structural blockers (duplicate UIDs still present, blank names) come from
 * validateCanonicalSchedule itself as severity "error", not from this map.
 */
export function severityForUnsupported(
  field: string,
  area: UnsupportedField["area"]
): ValidationSeverity {
  const f = field.toLowerCase();
  if (
    area === "project" &&
    (/remaining quirks/i.test(field) ||
      f.includes("currency") ||
      f === "cost_currency")
  ) {
    return "info";
  }
  if (
    f === "calendars" ||
    f === "baselines" ||
    f === "clndr_data" ||
    /column not in file/i.test(field) ||
    f.startsWith("unknown_tag:") ||
    f.startsWith("xer_table:")
  ) {
    return "info";
  }
  // CSV optional columns listed as unsupported when missing
  if (
    [
      "wbs",
      "parent",
      "predecessors",
      "percent",
      "resource",
      "constraint",
      "constraint date",
      "id / uid",
      "actual start",
      "actual finish",
    ].includes(f)
  ) {
    return "info";
  }
  // Only data that changes what the Gantt shows needs an acknowledgement;
  // cost/work/flag fields EdgeProjects never uses are info (see differences.ts).
  return differenceImpactOf(field) === "visible" ? "warning" : "info";
}

export function findDuplicateUids(tasks: CanonicalTask[]): number[] {
  const seen = new Map<number, number>();
  const dups = new Set<number>();
  for (const t of tasks) {
    const n = (seen.get(t.uid) ?? 0) + 1;
    seen.set(t.uid, n);
    if (n > 1) dups.add(t.uid);
  }
  return [...dups].sort((a, b) => a - b);
}

type DateField =
  | "start"
  | "finish"
  | "baselineStart"
  | "baselineFinish"
  | "constraintDate"
  | "actualStart"
  | "actualFinish";

const DATE_FIELDS: DateField[] = [
  "start",
  "finish",
  "baselineStart",
  "baselineFinish",
  "constraintDate",
  "actualStart",
  "actualFinish",
];

export type InvalidDateHit = {
  uid: number;
  name: string;
  field: DateField | "range";
  value: string;
};

export function findInvalidDates(tasks: CanonicalTask[]): InvalidDateHit[] {
  const out: InvalidDateHit[] = [];
  for (const t of tasks) {
    for (const field of DATE_FIELDS) {
      const value = t[field] ?? null;
      if (value == null || value === "") continue;
      if (!isValidIsoDate(value)) {
        out.push({ uid: t.uid, name: t.name, field, value });
      }
    }
    if (
      t.start &&
      t.finish &&
      isValidIsoDate(t.start) &&
      isValidIsoDate(t.finish) &&
      t.finish < t.start
    ) {
      out.push({
        uid: t.uid,
        name: t.name,
        field: "range",
        value: `${t.start}→${t.finish}`,
      });
    }
    if (
      t.actualStart &&
      t.actualFinish &&
      isValidIsoDate(t.actualStart) &&
      isValidIsoDate(t.actualFinish) &&
      t.actualFinish < t.actualStart
    ) {
      out.push({
        uid: t.uid,
        name: t.name,
        field: "range",
        value: `actual ${t.actualStart}→${t.actualFinish}`,
      });
    }
  }
  return out;
}

/** Predecessor links that would close a cycle if applied in file order. */
export function findCircularDeps(
  tasks: CanonicalTask[]
): { successorUid: number; predecessorUid: number; name: string }[] {
  const ids = new Set(tasks.map((t) => String(t.uid)));
  const nameByUid = new Map(tasks.map((t) => [t.uid, t.name]));
  const candidates: [string, string][] = [];
  for (const t of tasks) {
    for (const p of t.predecessors) {
      if (ids.has(String(p.uid))) candidates.push([String(t.uid), String(p.uid)]);
    }
  }
  // Same answers as wouldCreateCycle per link in file order, without
  // rebuilding the graph for every link (5,000+ task files took seconds).
  const guard = createCycleGuard(candidates);
  const hits: { successorUid: number; predecessorUid: number; name: string }[] =
    [];
  for (const t of tasks) {
    for (const p of t.predecessors) {
      if (!ids.has(String(p.uid))) continue;
      if (guard.wouldClose(String(t.uid), String(p.uid))) {
        hits.push({
          successorUid: t.uid,
          predecessorUid: p.uid,
          name: nameByUid.get(t.uid) ?? t.name,
        });
        continue;
      }
      guard.accept(String(t.uid), String(p.uid));
    }
  }
  return hits;
}

function scheduleSpan(tasks: CanonicalTask[]): {
  start: string | null;
  end: string | null;
  calendarDays: number | null;
} {
  let lo: string | null = null;
  let hi: string | null = null;
  for (const t of tasks) {
    if (t.start && isValidIsoDate(t.start)) {
      if (!lo || t.start < lo) lo = t.start;
    }
    if (t.finish && isValidIsoDate(t.finish)) {
      if (!hi || t.finish > hi) hi = t.finish;
    }
  }
  if (!lo || !hi) return { start: lo, end: hi, calendarDays: null };
  return {
    start: lo,
    end: hi,
    calendarDays: dayDelta(lo, hi) + 1,
  };
}

function costTotalOf(tasks: CanonicalTask[]): number | null {
  let sum = 0;
  let any = false;
  for (const t of tasks) {
    if (t.cost != null && Number.isFinite(t.cost)) {
      sum += t.cost;
      any = true;
    }
  }
  return any ? Math.round(sum * 100) / 100 : null;
}

/**
 * Critical tasks in the file, worked out as the Gantt will once it is
 * imported (lib/schedule/cpm-inputs.ts): each task on its own calendar from
 * the file (else the project calendar), with links, lags, constraints,
 * deadlines and zero-length milestones.
 */
function criticalTaskCount(parsed: CanonicalSchedule): number {
  if (!parsed.tasks.length) return 0;
  const calByUid = new Map(parsed.calendars.map((c) => [c.uid, c]));
  // As apply: the file's project calendar, else the first one.
  const projectRow = calByUid.get(parsed.projectCalendarUid ?? NaN) ?? parsed.calendars[0] ?? null;
  const workCal = new Map<number, WorkCalendar>();
  const calOf = (c: CanonicalCalendar): WorkCalendar => {
    let w = workCal.get(c.uid);
    if (!w) {
      w = toTimedWorkCalendar({
        weekdays: c.weekdays.map((working, day) => ({ day, working })),
        exceptions: c.exceptions,
        hours_per_day: c.hoursPerDay,
        working_times: c.workingTimes ?? null,
      });
      workCal.set(c.uid, w);
    }
    return w;
  };
  const rowOf = (key: string | null | undefined) => {
    const own = key ? calByUid.get(Number(key)) : undefined;
    return own ?? projectRow;
  };
  const hoursOf = (c: CanonicalCalendar | null) => (c && c.hoursPerDay > 0 ? c.hoursPerDay : 8);
  // Each task's summary, from the outline (rows are in file order).
  const open: { uid: number; level: number }[] = [];
  const parents = parsed.tasks.map((t) => {
    while (open.length && open[open.length - 1]!.level >= t.outlineLevel) open.pop();
    const up = open[open.length - 1];
    open.push({ uid: t.uid, level: t.outlineLevel });
    return up ? String(up.uid) : null;
  });
  const summaries = new Set(parents);
  const rows: CpmSourceTask[] = parsed.tasks.map((t, i) => ({
    id: String(t.uid),
    parent_id: parents[i],
    status: "todo",
    progress: t.percent,
    actual_start: t.actualStart ?? null,
    actual_finish: t.actualFinish ?? null,
    schedule_mode: t.manual === undefined ? null : t.manual ? "manual" : "auto",
    inactive: t.inactive === true,
    start_date: t.start && isValidIsoDate(t.start) ? t.start : null,
    end_date: t.finish && isValidIsoDate(t.finish) ? t.finish : null,
    start_time: t.startTime ?? null,
    end_time: t.finishTime ?? null,
    milestone: t.milestone,
    calendar_id: t.calendarUid != null ? String(t.calendarUid) : null,
    constraint_type: constraintFromMsp(t.constraintType),
    constraint_date: t.constraintDate ?? null,
    deadline: t.deadline ?? null,
    dependencies: t.predecessors.map((p) => ({
      depends_on_task_id: String(p.uid),
      type: p.type,
      lag_days: p.lagDays,
      // As apply: an hour lag keeps its hours.
      ...(p.lagHours != null ? { lag_unit: p.lagElapsed ?? ("h" as const), lag_hours: p.lagHours } : {}),
    })),
  }));
  const input = scheduleCpmInput(rows, {
    calendarFor: (key) => {
      const c = rowOf(key);
      return c ? calOf(c) : null;
    },
    hoursPerDayFor: (key) => hoursOf(rowOf(key)),
    lagHoursPerDay: hoursOf(projectRow),
  });
  try {
    // Summaries only frame their tasks: count the work.
    return computeCpm(input.tasks, input).filter((r) => r.critical && !summaries.has(r.id)).length;
  } catch {
    return 0;
  }
}

function issueFromUnsupported(u: UnsupportedField): ValidationIssue {
  const severity = severityForUnsupported(u.field, u.area);
  return {
    severity,
    code: `unsupported:${u.field}`,
    message: `${u.area}.${u.field} ×${u.count} not imported`,
    area: u.area,
    sample: u.sample,
  };
}

/**
 * Unsupported fields that stay as their own issue (not rolled into a summary).
 * Truncation is a real apply-path signal; keep it visible beside circular/CPM/etc.
 */
const DISTINCT_UNSUPPORTED_FIELDS = new Set(["truncated"]);

export function isDistinctUnsupportedField(field: string): boolean {
  return DISTINCT_UNSUPPORTED_FIELDS.has(field.toLowerCase());
}

/** Top-N field×count bits for collapsed summaries, e.g. "ActualCost×374, Work×371, and 38 more". */
export function formatUnsupportedFieldBits(
  fields: { field: string; count: number }[],
  topN = 8
): string {
  const sorted = [...fields].sort(
    (a, b) => b.count - a.count || a.field.localeCompare(b.field)
  );
  const top = sorted.slice(0, Math.max(0, topN));
  const rest = sorted.length - top.length;
  const bits = top.map((f) => `${f.field}×${f.count}`);
  if (rest > 0) bits.push(`and ${rest} more`);
  return bits.join(", ");
}

export type CollapseUnsupportedOptions = {
  /** How many field×count pairs to show before “and N more”. Default 8. */
  topN?: number;
  /** When true, even a single collapsible field becomes a summary. Default false. */
  collapseSingles?: boolean;
};

/**
 * Collapse mass unsupported:* noise into one summary per (severity, area).
 * Leaves truncated + non-unsupported issues untouched. Children hold full detail.
 */
export function collapseUnsupportedIssues(
  issues: ValidationIssue[],
  opts: CollapseUnsupportedOptions = {}
): ValidationIssue[] {
  const topN = opts.topN ?? 8;
  const collapseSingles = opts.collapseSingles ?? false;
  const kept: ValidationIssue[] = [];
  const groups = new Map<string, ValidationIssue[]>();

  for (const issue of issues) {
    if (!issue.code.startsWith("unsupported:")) {
      kept.push(issue);
      continue;
    }
    const field = issue.code.slice("unsupported:".length);
    if (isDistinctUnsupportedField(field)) {
      kept.push(issue);
      continue;
    }
    const area = issue.area ?? "project";
    const key = `${issue.severity}\0${area}`;
    const list = groups.get(key);
    if (list) list.push(issue);
    else groups.set(key, [issue]);
  }

  const collapsed: ValidationIssue[] = [];
  for (const [key, group] of groups) {
    if (group.length === 1 && !collapseSingles) {
      collapsed.push(group[0]!);
      continue;
    }
    const sep = key.indexOf("\0");
    const severity = key.slice(0, sep) as ValidationSeverity;
    const area = key.slice(sep + 1) as UnsupportedField["area"];
    const fieldRows = group.map((g) => {
      const field = g.code.slice("unsupported:".length);
      const m = /×(\d+)/.exec(g.message);
      const count = m ? Number(m[1]) : 1;
      return { field, count };
    });
    const bits = formatUnsupportedFieldBits(fieldRows, topN);
    const verb =
      severity === "info"
        ? "not used by EdgeProjects (no effect on dates or links)"
        : "not imported";
    collapsed.push({
      severity,
      code: `unsupported_fields:${area}`,
      message: `${group.length} ${area} fields ${verb} (${bits})`,
      area,
      children: group,
    });
  }

  // Preserve relative order: non-unsupported / distinct first (as encountered),
  // then collapsed groups in first-seen order (Map insertion).
  return [...kept, ...collapsed];
}

/** Build issues from unsupported rows, collapsing mass field noise. */
export function issuesFromUnsupportedFields(
  unsupported: UnsupportedField[],
  opts?: CollapseUnsupportedOptions
): ValidationIssue[] {
  const raw = unsupported.map(issueFromUnsupported);
  return collapseUnsupportedIssues(raw, opts);
}

/**
 * Pre-import validation on a CanonicalSchedule.
 * Errors block apply; warnings/info surface on preview and the downloadable report.
 */
export function validateCanonicalSchedule(
  parsed: CanonicalSchedule
): ImportValidationReport {
  const issues: ValidationIssue[] = [];

  if (!parsed.tasks.length) {
    issues.push({
      severity: "error",
      code: "no_tasks",
      message: "No tasks found in the file.",
      area: "project",
    });
  }

  const blankNames = parsed.tasks.filter((t) => !t.name.trim());
  for (const t of blankNames.slice(0, 20)) {
    issues.push({
      severity: "error",
      code: "blank_task_name",
      message: `Task UID ${t.uid} has a blank name.`,
      area: "task",
      uid: t.uid,
    });
  }
  if (blankNames.length > 20) {
    issues.push({
      severity: "error",
      code: "blank_task_name",
      message: `…and ${blankNames.length - 20} more blank task name(s).`,
      area: "task",
    });
  }

  const dupUids = findDuplicateUids(parsed.tasks);
  for (const uid of dupUids.slice(0, 20)) {
    issues.push({
      severity: "error",
      code: "duplicate_uid",
      message: `Duplicate task UID ${uid} — match/replace would collide.`,
      area: "task",
      uid,
      sample: String(uid),
    });
  }
  if (dupUids.length > 20) {
    issues.push({
      severity: "error",
      code: "duplicate_uid",
      message: `…and ${dupUids.length - 20} more duplicate UID(s).`,
      area: "task",
    });
  }

  const badDates = findInvalidDates(parsed.tasks);
  for (const hit of badDates.slice(0, 30)) {
    issues.push({
      severity: "warning",
      code: hit.field === "range" ? "date_range" : "invalid_date",
      message:
        hit.field === "range"
          ? `Task “${hit.name}” has finish before start (${hit.value}).`
          : `Task “${hit.name}” has invalid ${hit.field}: ${hit.value}`,
      area: "task",
      uid: hit.uid,
      sample: hit.value,
    });
  }
  if (badDates.length > 30) {
    issues.push({
      severity: "warning",
      code: "invalid_date",
      message: `…and ${badDates.length - 30} more invalid date issue(s).`,
      area: "task",
    });
  }

  const cycles = findCircularDeps(parsed.tasks);
  for (const c of cycles.slice(0, 20)) {
    issues.push({
      severity: "warning",
      code: "circular_link",
      message: `Circular link: UID ${c.predecessorUid} → “${c.name}” (UID ${c.successorUid}); link will be skipped on apply.`,
      area: "dependency",
      uid: c.successorUid,
      sample: `${c.predecessorUid}→${c.successorUid}`,
    });
  }
  if (cycles.length > 20) {
    issues.push({
      severity: "warning",
      code: "circular_link",
      message: `…and ${cycles.length - 20} more circular link(s).`,
      area: "dependency",
    });
  }

  issues.push(...issuesFromUnsupportedFields(parsed.unsupported));

  for (const w of parsed.warnings) {
    issues.push({
      severity: "warning",
      code: "parser_warning",
      message: w,
      area: "project",
    });
  }

  for (const r of parsed.recomputed) {
    issues.push({
      severity: "info",
      code: `recomputed:${r.field}`,
      message: `${r.field} — ${r.reason}`,
      area: "project",
    });
  }

  const span = scheduleSpan(parsed.tasks);
  const truncated = parsed.unsupported.some((u) => u.field === "truncated");
  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warningCount = issues.filter((i) => i.severity === "warning").length;
  const infoCount = issues.filter((i) => i.severity === "info").length;

  const stats: ImportPreviewStats = {
    taskCount: parsed.tasks.length,
    calendarCount: parsed.calendars.length,
    resourceCount: parsed.resources.length,
    assignmentCount: parsed.assignments.length,
    milestoneCount: parsed.tasks.filter((t) => t.milestone).length,
    summaryCount: parsed.tasks.filter((t) => t.summary).length,
    spanStart: span.start,
    spanEnd: span.end,
    spanCalendarDays: span.calendarDays,
    costTotal: costTotalOf(parsed.tasks),
    duplicateUidCount: dupUids.length,
    invalidDateCount: badDates.length,
    circularDepCount: cycles.length,
    criticalTaskCount: criticalTaskCount(parsed),
    truncated,
    errorCount,
    warningCount,
    infoCount,
    canApply: errorCount === 0 && parsed.tasks.length > 0,
  };

  return { issues, stats };
}

/** Human one-liner for preview chrome. */
export function summarizeValidationStats(stats: ImportPreviewStats): string {
  const bits = [
    `${stats.taskCount} tasks`,
    `${stats.calendarCount} calendars`,
    `${stats.resourceCount} resources`,
    `${stats.assignmentCount} assignments`,
  ];
  if (stats.spanStart && stats.spanEnd) {
    bits.push(
      `span ${stats.spanStart} → ${stats.spanEnd}` +
        (stats.spanCalendarDays != null
          ? ` (${stats.spanCalendarDays}d)`
          : "")
    );
  }
  if (stats.costTotal != null) bits.push(`cost Σ ${stats.costTotal}`);
  if (stats.criticalTaskCount)
    bits.push(`${stats.criticalTaskCount} critical`);
  if (stats.duplicateUidCount)
    bits.push(`${stats.duplicateUidCount} duplicate UID`);
  if (stats.invalidDateCount)
    bits.push(`${stats.invalidDateCount} date issue`);
  if (stats.circularDepCount)
    bits.push(`${stats.circularDepCount} circular link`);
  if (stats.truncated) bits.push("cap 500");
  return bits.join(" · ");
}
