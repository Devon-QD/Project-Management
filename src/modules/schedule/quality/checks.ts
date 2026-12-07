/**
 * The 14-point schedule check (1.50.0), after the DCMA 14-point assessment
 * that owners and planners run on every schedule submission and update.
 *
 * Pure: it reads a snapshot (snapshot.ts) and returns each check with its
 * figure, its target and the tasks behind it. Counts are over tasks, not
 * summaries (summaries only frame their subtasks); most checks look at
 * unfinished tasks only, as the assessment does.
 */
import {
  CONSTRAINT_LABELS,
  HARD_CONSTRAINTS,
  HIGH_DAYS,
  SCHEDULE_CHECK_META,
  type CheckResult,
  type CheckStatus,
  type CheckTask,
  type QualityLink,
  type QualitySnapshot,
  type QualityTask,
  type ScheduleCheckId,
  type ScheduleCheckReport,
} from "@/modules/schedule/quality/types";

/** Tasks listed per check unless asked otherwise. */
export const CHECK_SAMPLE = 50;
const EPS = 1e-6;

const LINK_NAMES: Record<QualityLink["type"], string> = {
  FS: "finish-to-start",
  SS: "start-to-start",
  FF: "finish-to-finish",
  SF: "start-to-finish",
};

function fmtDays(n: number): string {
  const r = Math.round(n * 10) / 10;
  const abs = Math.abs(r);
  return `${r < 0 ? "−" : ""}${abs} working day${abs === 1 ? "" : "s"}`;
}

function fmtPct(ratio: number): string {
  const p = Math.round(ratio * 1000) / 10;
  return `${p}%`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "1 Feb 2027" (as en-GB writes it; by hand, since a list can have thousands). */
function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

function fmtIndex(v: number): string {
  return v.toFixed(2);
}

type Hit = { task: QualityTask; detail: string; sort: number };

function result(
  id: ScheduleCheckId,
  status: CheckStatus,
  fields: Partial<Omit<CheckResult, "id" | "no" | "name" | "target" | "status">> & { hits?: Hit[] },
  sample: number
): CheckResult {
  const meta = SCHEDULE_CHECK_META[id];
  const hits = (fields.hits ?? []).slice().sort((a, b) => b.sort - a.sort);
  const tasks: CheckTask[] = hits.slice(0, sample).map((h) => ({
    id: h.task.id,
    name: h.task.name,
    wbs: h.task.wbs,
    detail: h.detail,
  }));
  return {
    id,
    no: meta.no,
    name: meta.name,
    target: meta.target,
    status,
    result: fields.result ?? "",
    count: fields.count ?? hits.length,
    total: fields.total ?? 0,
    value: fields.value ?? null,
    ...(fields.note ? { note: fields.note } : {}),
    tasks,
    more: Math.max(0, hits.length - tasks.length),
  };
}

/** "3 of 120 · 2.5%", pass when the share is at most `max`. */
function shareCheck(
  id: ScheduleCheckId,
  hits: Hit[],
  total: number,
  max: number,
  sample: number,
  noun: string
): CheckResult {
  if (total === 0) {
    return result(id, "na", { result: `No ${noun}`, total: 0, note: `There are no ${noun} to check.` }, sample);
  }
  const ratio = hits.length / total;
  const status: CheckStatus = ratio <= max + EPS ? "pass" : "fail";
  return result(
    id,
    status,
    { hits, total, value: ratio, result: `${hits.length} of ${total} · ${fmtPct(ratio)}` },
    sample
  );
}

export function runScheduleChecks(s: QualitySnapshot, opts: { sample?: number } = {}): ScheduleCheckReport {
  const sample = opts.sample ?? CHECK_SAMPLE;
  const byId = new Map(s.tasks.map((t) => [t.id, t]));
  const acts = s.tasks.filter((t) => !t.summary);
  const open = acts.filter((t) => !t.complete);
  const sd = s.statusDate.slice(0, 10);

  // ---- links in and out, with a summary's links counting for its subtasks.
  const predsOf = new Map<string, QualityLink[]>();
  const succsOf = new Map<string, QualityLink[]>();
  for (const l of s.links) {
    if (!byId.has(l.pred) || !byId.has(l.succ)) continue;
    (predsOf.get(l.succ) ?? predsOf.set(l.succ, []).get(l.succ)!).push(l);
    (succsOf.get(l.pred) ?? succsOf.set(l.pred, []).get(l.pred)!).push(l);
  }
  const inherited = (t: QualityTask, map: Map<string, QualityLink[]>): boolean => {
    const seen = new Set<string>();
    let cur: QualityTask | undefined = t;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      if ((map.get(cur.id)?.length ?? 0) > 0) return true;
      cur = cur.parent ? byId.get(cur.parent) : undefined;
    }
    return false;
  };
  let projectStart: string | null = null;
  let projectFinish: string | null = null;
  for (const t of acts) {
    if (t.start && (!projectStart || t.start < projectStart)) projectStart = t.start;
    if (t.finish && (!projectFinish || t.finish > projectFinish)) projectFinish = t.finish;
  }
  const label = (id: string) => {
    const t = byId.get(id);
    return t ? `${t.wbs ? `${t.wbs} ` : ""}${t.name}` : "a removed task";
  };

  const checks: CheckResult[] = [];

  // 1. Missing logic
  {
    const hits: Hit[] = [];
    for (const t of open) {
      let hasPred = inherited(t, predsOf);
      let hasSucc = inherited(t, succsOf);
      // The project's start and finish milestones close the network.
      if (!hasPred && t.milestone && t.start && t.start === projectStart) hasPred = true;
      if (!hasSucc && t.milestone && t.finish && t.finish === projectFinish) hasSucc = true;
      if (hasPred && hasSucc) continue;
      const detail = !hasPred && !hasSucc ? "No predecessor or successor" : !hasPred ? "No predecessor" : "No successor";
      hits.push({ task: t, detail, sort: !hasPred && !hasSucc ? 2 : 1 });
    }
    checks.push(shareCheck("logic", hits, open.length, 0.05, sample, "unfinished tasks"));
  }

  // Links into unfinished work (2–4).
  const openLinks = s.links.filter((l) => {
    const succ = byId.get(l.succ);
    return succ && byId.has(l.pred) && !succ.complete;
  });
  const linkHit = (l: QualityLink, detail: string, sort: number): Hit => ({ task: byId.get(l.succ)!, detail, sort });

  // 2. Leads
  {
    const hits = openLinks
      .filter((l) => l.lag < -EPS)
      .map((l) => linkHit(l, `${fmtDays(l.lag).replace("−", "")} lead on the ${LINK_NAMES[l.type]} link from ${label(l.pred)}`, -l.lag));
    const total = openLinks.length;
    checks.push(
      total === 0
        ? result("leads", "na", { result: "No links", note: "There are no links into unfinished tasks." }, sample)
        : result(
            "leads",
            hits.length === 0 ? "pass" : "fail",
            { hits, total, value: hits.length / total, result: `${hits.length} of ${total} links` },
            sample
          )
    );
  }

  // 3. Lags
  {
    const hits = openLinks
      .filter((l) => l.lag > EPS)
      .map((l) => linkHit(l, `${fmtDays(l.lag)} lag on the ${LINK_NAMES[l.type]} link from ${label(l.pred)}`, l.lag));
    checks.push(shareCheck("lags", hits, openLinks.length, 0.05, sample, "links into unfinished tasks"));
  }

  // 4. Link types
  {
    const total = openLinks.length;
    const others = openLinks.filter((l) => l.type !== "FS");
    if (total === 0) {
      checks.push(result("rel_types", "na", { result: "No links", note: "There are no links into unfinished tasks." }, sample));
    } else {
      const fs = (total - others.length) / total;
      const sf = others.filter((l) => l.type === "SF").length;
      const hits = others.map((l) =>
        linkHit(l, `${LINK_NAMES[l.type]} link from ${label(l.pred)}`, l.type === "SF" ? 2 : 1)
      );
      checks.push(
        result(
          "rel_types",
          fs >= 0.9 - EPS ? "pass" : "fail",
          {
            hits,
            total,
            value: fs,
            result: `${fmtPct(fs)} finish-to-start`,
            note: sf ? `${sf} start-to-finish link${sf === 1 ? "" : "s"}.` : undefined,
          },
          sample
        )
      );
    }
  }

  // 5. Hard constraints
  {
    const hits = open
      .filter((t) => t.constraint && HARD_CONSTRAINTS.has(t.constraint))
      .map((t) => ({
        task: t,
        detail: `${CONSTRAINT_LABELS[t.constraint!] ?? t.constraint}${t.constraintDate ? ` ${fmtDate(t.constraintDate)}` : ""}`,
        sort: t.critical ? 1 : 0,
      }));
    checks.push(shareCheck("hard_constraints", hits, open.length, 0.05, sample, "unfinished tasks"));
  }

  const withFloat = open.filter((t) => t.float != null);

  // 6. High float
  {
    const hits = withFloat
      .filter((t) => t.float! > HIGH_DAYS + EPS)
      .map((t) => ({ task: t, detail: `${fmtDays(t.float!)} of float`, sort: t.float! }));
    checks.push(shareCheck("high_float", hits, withFloat.length, 0.05, sample, "unfinished tasks on the critical path calculation"));
  }

  // 7. Negative float
  {
    const hits = withFloat
      .filter((t) => t.float! < -EPS)
      .map((t) => ({ task: t, detail: `${fmtDays(t.float!)} of float`, sort: -t.float! }));
    const total = withFloat.length;
    checks.push(
      total === 0
        ? result("negative_float", "na", { result: "No tasks", note: "No unfinished tasks are on the critical path calculation." }, sample)
        : result(
            "negative_float",
            hits.length === 0 ? "pass" : "fail",
            { hits, total, value: hits.length / total, result: `${hits.length} of ${total} · ${fmtPct(hits.length / total)}` },
            sample
          )
    );
  }

  // 8. Long tasks
  {
    const tasks = open.filter((t) => !t.milestone);
    const hits = tasks
      .filter((t) => t.duration > HIGH_DAYS + EPS)
      .map((t) => ({ task: t, detail: `${fmtDays(t.duration)} long`, sort: t.duration }));
    checks.push(shareCheck("high_duration", hits, tasks.length, 0.05, sample, "unfinished tasks"));
  }

  // 9. Invalid dates
  {
    const hits: Hit[] = [];
    for (const t of acts) {
      const why: string[] = [];
      if (t.actualStart && t.actualStart > sd) why.push(`actual start ${fmtDate(t.actualStart)} is after the status date`);
      if (t.actualFinish && t.actualFinish > sd) why.push(`actual finish ${fmtDate(t.actualFinish)} is after the status date`);
      if (!t.complete) {
        if (!t.started && t.start && t.start < sd) why.push(`not started, planned start ${fmtDate(t.start)} is before the status date`);
        else if (t.finish && t.finish < sd) why.push(`not finished, planned finish ${fmtDate(t.finish)} is before the status date`);
      }
      if (why.length) {
        const text = why.join("; ");
        hits.push({ task: t, detail: text.charAt(0).toUpperCase() + text.slice(1), sort: why.length });
      }
    }
    const total = acts.length;
    checks.push(
      total === 0
        ? result("invalid_dates", "na", { result: "No tasks", note: "There are no tasks to check." }, sample)
        : result(
            "invalid_dates",
            hits.length === 0 ? "pass" : "fail",
            {
              hits,
              total,
              value: hits.length / total,
              result: `${hits.length} of ${total}`,
              note: `Status date ${fmtDate(sd)}.`,
            },
            sample
          )
    );
  }

  // 10. Resources
  {
    const tasks = open.filter((t) => !t.milestone && t.duration > EPS);
    if (!s.resourceLoaded) {
      checks.push(
        result(
          "resources",
          "na",
          { result: "Not resource-loaded", note: "No resources are assigned in this schedule, so this check doesn't apply." },
          sample
        )
      );
    } else {
      const hits = tasks.filter((t) => !t.hasResources).map((t) => ({ task: t, detail: "No resources", sort: t.duration }));
      const total = tasks.length;
      checks.push(
        total === 0
          ? result("resources", "na", { result: "No tasks", note: "No unfinished tasks with a duration." }, sample)
          : result(
              "resources",
              hits.length === 0 ? "pass" : "fail",
              { hits, total, value: hits.length / total, result: `${hits.length} of ${total} · ${fmtPct(hits.length / total)}` },
              sample
            )
      );
    }
  }

  // Tasks the baseline had finishing by the status date (11, 14).
  const due = acts.filter((t) => t.baselineFinish && t.baselineFinish <= sd);
  const noBaseline = "Save a baseline to run this check.";

  // 11. Missed tasks
  {
    if (!s.baselineName) {
      checks.push(result("missed_tasks", "na", { result: "No baseline", note: noBaseline }, sample));
    } else if (due.length === 0) {
      checks.push(
        result(
          "missed_tasks",
          "na",
          { result: "None due yet", note: `The baseline has no tasks finishing by the status date (${fmtDate(sd)}).` },
          sample
        )
      );
    } else {
      const hits: Hit[] = [];
      for (const t of due) {
        const done = t.complete ? (t.actualFinish ?? t.finish) : null;
        if (t.complete && done && done <= t.baselineFinish!) continue;
        hits.push({
          task: t,
          detail: t.complete
            ? `Finished ${fmtDate(done)}, baseline finish ${fmtDate(t.baselineFinish)}`
            : `Not finished, baseline finish ${fmtDate(t.baselineFinish)}`,
          sort: t.complete ? 0 : 1,
        });
      }
      checks.push(shareCheck("missed_tasks", hits, due.length, 0.05, sample, "tasks due by the status date"));
    }
  }

  // 12. Critical path test
  {
    const cp = s.cpTest;
    if (!cp) {
      checks.push(
        result(
          "critical_path_test",
          "na",
          { result: "Not run", note: "There is no unfinished critical task to test with." },
          sample
        )
      );
    } else {
      const t = byId.get(cp.taskId);
      checks.push(
        result(
          "critical_path_test",
          cp.pass ? "pass" : "fail",
          {
            result: cp.pass ? "Pass" : "Fail",
            count: cp.pass ? 0 : 1,
            total: 1,
            value: cp.pass ? 1 : 0,
            note: `A ${cp.delayDays}-working-day delay on ${t ? label(t.id) : cp.taskName} moved the project finish ${cp.movedDays} calendar days (${fmtDate(cp.finishBefore)} → ${fmtDate(cp.finishAfter)}).`,
            hits: t ? [{ task: t, detail: `Delayed by ${cp.delayDays} working days for the test`, sort: 0 }] : [],
          },
          sample
        )
      );
    }
  }

  // 13. CPLI
  {
    if (!s.baselineName || s.finishFloatDays == null) {
      checks.push(result("cpli", "na", { result: "No baseline", note: noBaseline }, sample));
    } else if (s.remainingDays == null || s.remainingDays <= 0) {
      checks.push(
        result(
          "cpli",
          "na",
          { result: "Finished", note: "The forecast finish is on or before the status date." },
          sample
        )
      );
    } else {
      const v = (s.remainingDays + s.finishFloatDays) / s.remainingDays;
      checks.push(
        result(
          "cpli",
          v >= 0.95 - EPS ? "pass" : "fail",
          {
            result: fmtIndex(v),
            value: v,
            count: 0,
            total: 0,
            note: `${s.remainingDays} working days to the forecast finish (${fmtDate(s.finish)}); ${s.finishFloatDays >= 0 ? `${s.finishFloatDays} ahead of` : `${-s.finishFloatDays} behind`} the baseline finish (${fmtDate(s.baselineFinish)}).`,
          },
          sample
        )
      );
    }
  }

  // 14. BEI
  {
    if (!s.baselineName) {
      checks.push(result("bei", "na", { result: "No baseline", note: noBaseline }, sample));
    } else if (due.length === 0) {
      checks.push(
        result(
          "bei",
          "na",
          { result: "None due yet", note: `The baseline has no tasks finishing by the status date (${fmtDate(sd)}).` },
          sample
        )
      );
    } else {
      const finished = acts.filter((t) => t.complete && t.baselineFinish).length;
      const v = finished / due.length;
      const hits = due
        .filter((t) => !t.complete)
        .map((t) => ({ task: t, detail: `Baseline finish ${fmtDate(t.baselineFinish)}`, sort: 0 }));
      checks.push(
        result(
          "bei",
          v >= 0.95 - EPS ? "pass" : "fail",
          {
            hits,
            result: fmtIndex(v),
            value: v,
            count: hits.length,
            total: due.length,
            note: `${finished} finished; ${due.length} due by ${fmtDate(sd)} in the baseline.`,
          },
          sample
        )
      );
    }
  }

  checks.sort((a, b) => a.no - b.no);
  return {
    version: 1,
    statusDate: sd,
    statusDateFrom: s.statusDateFrom,
    baselineName: s.baselineName,
    tasks: acts.length,
    incomplete: open.length,
    links: s.links.length,
    critical: acts.filter((t) => t.critical).length,
    finish: s.finish,
    baselineFinish: s.baselineFinish,
    checks,
    passed: checks.filter((c) => c.status === "pass").length,
    failed: checks.filter((c) => c.status === "fail").length,
    na: checks.filter((c) => c.status === "na").length,
  };
}
