import { isoDay } from "@/lib/schedule/progress";
import { SECURITY_KINDS } from "@/modules/contracts/vocabulary";
import {
  deadlineLabel,
  formatIsoDate,
  formatMoney,
  wholeMoney,
} from "@/modules/reports/format";
import type {
  GanttRowSnap,
  ProjectReportData,
  TaskSnap,
} from "@/modules/reports/types";

/**
 * What the four-page report says, worked out from the saved snapshot. Every
 * sentence follows from a figure in the snapshot, so a report saved earlier
 * gets the same pages; facts it doesn't hold are left out, never guessed.
 */

export type Decision = { what: string; why: string; who: string; due: string; late: boolean };
export type RiskLine = { risk: string; effect: string; next: string; who: string };
export type ContractLine = {
  item: string;
  detail: string | null;
  actor: string;
  due: string | null;
  standing: string;
  tone: "late" | "soon" | null;
};

const NUMBER_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

/** "Five tasks", "12 tasks", "One task". */
export function countOf(n: number, one: string, many = `${one}s`): string {
  return `${NUMBER_WORDS[n] ?? n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

/** Shorten a long name for a heading or a table cell. */
export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

const lowerFirst = (s: string) => s[0]!.toLowerCase() + s.slice(1);
const NOBODY = "Not assigned";

const SIDE_WORD: Record<string, string> = {
  contractor: "Contractor",
  employer: "Employer",
  engineer: "Engineer",
  subcontractor: "Subcontractor",
};

const SECURITY_LABEL: Record<string, string> = Object.fromEntries(
  SECURITY_KINDS.map((k) => [k.value, k.label])
);

/** Days from the report date to `iso` (negative = already past). */
function daysTo(d: ProjectReportData, iso: string) {
  return isoDay(iso) - isoDay(d.asOf);
}

function dueText(d: ProjectReportData, iso: string) {
  return daysTo(d, iso) < 0 ? `Was due ${formatIsoDate(iso)}` : formatIsoDate(iso);
}

function standing(days: number): Pick<ContractLine, "standing" | "tone"> {
  if (days < 0) return { standing: `${plural(-days, "day")} past`, tone: "late" };
  if (days === 0) return { standing: "Today", tone: "soon" };
  return { standing: `${plural(days, "day")} left`, tone: days <= 30 ? "soon" : null };
}

/** Site and office tasks past their finish date, the ones that can go now first. */
export function lateWork(d: ProjectReportData): TaskSnap[] {
  return d.schedule.overdue
    .filter((t) => !t.contractTask)
    .slice()
    .sort(
      (a, b) =>
        Number(Boolean(a.waitingOn?.length)) - Number(Boolean(b.waitingOn?.length)) ||
        (a.end ?? "").localeCompare(b.end ?? "")
    );
}

/** The late task that could go now and holds up the most others. */
export function blocker(late: TaskSnap[]): TaskSnap | null {
  return late.reduce<TaskSnap | null>(
    (best, t) => ((t.holdsUp ?? 0) > (best?.holdsUp ?? 0) ? t : best),
    null
  );
}

export function finishDates(d: ProjectReportData) {
  const completion = d.schedule.milestones.find((m) => m.title === "Project completion");
  const planned = d.schedule.planFinish?.date ?? completion?.date ?? d.schedule.gantt.to ?? null;
  const contract = d.contract?.currentCompletion ?? null;
  const target = contract ?? d.project.end_date;
  return {
    planned,
    task: d.schedule.planFinish?.title ?? null,
    target,
    targetName: contract ? "the contract date" : "the project end date",
    days: planned && target ? isoDay(planned) - isoDay(target) : null,
  };
}

/**
 * Late tasks whose own finish date is still in the past: nobody has given
 * them a new one. Contract tasks are counted with the contract, so the first
 * two pages give one number.
 */
export function staleTasks(d: ProjectReportData): TaskSnap[] {
  return lateWork(d).filter((t) => t.end != null && t.end.slice(0, 10) < d.asOf);
}

function finishIsUnsafe(d: ProjectReportData) {
  const stale = staleTasks(d);
  if (!stale.length) return false;
  return (
    stale.some((t) => t.critical || (t.holdsUp ?? 0) > 0) ||
    d.summary.svPts <= -15 ||
    stale.length >= d.summary.taskCount * 0.2
  );
}

/** Page 1: the answer, in two sentences. */
export function headline(d: ProjectReportData): string {
  const s = d.summary;
  if (!s.taskCount) return "No work has been scheduled yet, so progress can’t be measured.";
  const planned = Math.round(s.plannedPct);
  const gap = s.pctComplete - planned;
  const progress =
    s.pctComplete >= 100
      ? "The work is complete."
      : Math.abs(gap) <= 2
        ? `The work is ${s.pctComplete}% done, in line with the plan.`
        : gap < 0
          ? `The work is ${s.pctComplete}% done and the plan says ${planned}%.`
          : `The work is ${s.pctComplete}% done, ahead of the ${planned}% planned.`;
  if (s.pctComplete >= 100) return progress;

  const f = finishDates(d);
  const stale = staleTasks(d).length;
  if (stale && f.planned) {
    const tasks = countOf(stale, "task");
    return `${progress} ${tasks} ${stale === 1 ? "has" : "have"} passed ${
      stale === 1 ? "its finish date and needs a new one" : "their finish dates and need new ones"
    }, so the planned finish of ${formatIsoDate(f.planned)} ${
      finishIsUnsafe(d) ? "can’t be relied on" : "needs checking"
    }.`;
  }
  if (!f.planned) return progress;
  if (f.days == null) return `${progress} The planned finish is ${formatIsoDate(f.planned)}.`;
  const against =
    f.days === 0
      ? `on ${f.targetName}`
      : `${plural(Math.abs(f.days), "day")} ${f.days > 0 ? "after" : "before"} ${f.targetName}`;
  return `${progress} The planned finish is ${formatIsoDate(f.planned)}, ${against}.`;
}

export const MAX_DECISIONS = 5;

/** Page 1: what somebody has to decide or do, the most pressing first. */
export function decisions(d: ProjectReportData): Decision[] {
  const out: Decision[] = [];
  const manager = d.project.manager ?? NOBODY;
  const late = staleTasks(d);
  if (late.length) {
    const first = blocker(late) ?? late[0]!;
    const waiting = first.holdsUp ?? 0;
    out.push({
      what: late.length === 1 ? `Replan ${clip(first.title, 40)}` : `Replan ${plural(late.length, "late task")}`,
      why: `${clip(first.title, 40)} is ${first.progress}% done${
        waiting ? ` and ${plural(waiting, "task")} ${waiting === 1 ? "waits" : "wait"} on it` : ""
      }`,
      who: manager,
      due: "Overdue",
      late: true,
    });
  }

  const c = d.contract;
  const covered = new Set<string>();
  for (const x of c?.deadlinesDue14 ?? []) {
    if (!x.ours) continue;
    const number = x.subject?.split(" ")[0];
    if (number) covered.add(number);
    if (x.ruleKey === "security.expiry") covered.add("security");
    const change = c?.variations?.find((v) => v.number === number);
    out.push({
      what: x.ruleKey.startsWith("security.")
        ? "Renew the security"
        : `${deadlineLabel(x.ruleKey)}${number ? ` for ${number}` : ""}`,
      why:
        x.consequence === "time_bar"
          ? "The right to claim may be lost"
          : change
            ? `${change.title}, ${wholeMoney(change.amount)}${change.scheduleDays ? ` and ${plural(change.scheduleDays, "day")}` : ""}`
            : (x.subject ?? "Contract deadline"),
      who: x.who ?? manager,
      due: dueText(d, x.due),
      late: daysTo(d, x.due) < 0,
    });
  }

  for (const a of d.procurement.pendingApprovals) {
    const due = a.due.slice(0, 10);
    out.push({
      what: `Approve ${a.po}`,
      why: `Order for ${wholeMoney(a.amount)} is waiting`,
      who: a.role,
      due: dueText(d, due),
      late: daysTo(d, due) < 0,
    });
  }

  for (const co of d.cost.changeOrders) {
    if (!["pending", "draft"].includes(co.status) || covered.has(co.number)) continue;
    out.push({
      what: `Decide ${co.number}`,
      why: `${co.title}, ${wholeMoney(co.amount)}${co.scheduleDays ? ` and ${plural(co.scheduleDays, "day")}` : ""}`,
      who: manager,
      due: "No date set",
      late: false,
    });
  }

  if (!covered.has("security")) {
    for (const s of c?.securities ?? []) {
      if (s.status !== "active" || !s.expiresAt || s.daysToExpiry == null || s.daysToExpiry > 30) continue;
      out.push({
        what: `Renew the ${lowerFirst(SECURITY_LABEL[s.kind] ?? "security")}`,
        why: `${wholeMoney(s.amount)}, ${s.issuer}`,
        who: manager,
        due: s.daysToExpiry < 0 ? `Expired ${formatIsoDate(s.expiresAt)}` : formatIsoDate(s.expiresAt),
        late: s.daysToExpiry < 0,
      });
    }
  }
  return out;
}

export function timeTitle(d: ProjectReportData): { title: string; sub: string } {
  if (!d.summary.taskCount)
    return { title: "There is no schedule yet", sub: "Add tasks with start and finish dates to report on time." };
  const late = lateWork(d);
  const total = `${d.summary.taskCount.toLocaleString("en-US")} ${d.summary.taskCount === 1 ? "task" : "tasks"} in the plan.`;
  if (!late.length) return { title: "No site work is late", sub: total };
  const worst = blocker(late);
  if (worst?.holdsUp) {
    return {
      title: `${clip(worst.title, 48)} is holding up ${lowerFirst(countOf(worst.holdsUp, "other task"))}`,
      sub: `${countOf(late.length, "task is", "tasks are")} late, out of ${total}`,
    };
  }
  return { title: `${countOf(late.length, "task is", "tasks are")} late`, sub: total };
}

/** Page 2: how much weight the dates can bear. */
export function trustNote(d: ProjectReportData): string[] {
  const out: string[] = [];
  const f = finishDates(d);
  const stale = staleTasks(d);
  if (stale.length) {
    out.push(
      `${countOf(stale.length, "unfinished task has", "unfinished tasks have")} a finish date in the past. Until ${
        stale.length === 1 ? "it is" : "they are"
      } replanned, the plan shows less delay than there is.`
    );
    if (f.planned && f.task && f.planned >= d.asOf)
      out.push(`The planned finish of ${formatIsoDate(f.planned)} is set by “${clip(f.task, 60)}”.`);
  } else if (d.summary.taskCount) {
    out.push("Every unfinished task has a finish date still to come.");
  }
  if (!d.schedule.baselineName && d.summary.taskCount)
    out.push("No baseline is saved, so progress is compared with today’s dates, not the original plan.");
  const band = d.schedule.finishBand;
  if (band)
    out.push(
      `At the pace tasks have been finishing, there is an even chance of being done by ${formatIsoDate(band.p50Date)} and an 85% chance by ${formatIsoDate(band.p85Date)}.`
    );
  return out;
}

export function hasMoney(d: ProjectReportData) {
  return d.cost.totals.revised > 0 || d.cost.totals.actual > 0;
}

export function moneyTitle(d: ProjectReportData): { title: string; sub: string } {
  const { evm, totals } = d.cost;
  if (!hasMoney(d))
    return { title: "No budget or spending is recorded", sub: "Add a budget to report on money." };
  const over = totals.forecast - totals.revised;
  const outlook =
    totals.revised <= 0
      ? "There is no budget to compare it with."
      : over > 0
        ? `The forecast is ${wholeMoney(over)} over budget.`
        : over < 0
          ? `The forecast is ${wholeMoney(-over)} under budget.`
          : "The forecast is on budget.";
  if (!totals.actual) return { title: "Nothing has been spent yet", sub: outlook };
  const spent = `${wholeMoney(totals.actual)} has been spent`;
  if (d.summary.cpi == null || totals.revised <= 0) return { title: spent, sub: outlook };
  const title =
    d.summary.cpi < 0.95
      ? "Spending is ahead of the work done"
      : d.summary.cpi > 1.05
        ? "The work done has cost less than planned"
        : "Spending matches the work done";
  return { title, sub: `${spent} for work the budget values at ${wholeMoney(evm.ev)}. ${outlook}` };
}

export const MAX_CONTRACT_LINES = 4;

/** Page 3: what is due under the contract, the oldest date first. */
export function contractLines(d: ProjectReportData): ContractLine[] {
  const c = d.contract;
  if (!c) return [];
  const actor = (side: string | null | undefined, ours: boolean) =>
    ours ? "Us" : side ? (SIDE_WORD[side] ?? side) : "Them";
  const rows: ContractLine[] = c.deadlinesDue14.map((x) => ({
    item: deadlineLabel(x.ruleKey),
    detail: x.subject ?? null,
    actor: actor(x.side, x.ours),
    due: x.due,
    ...standing(daysTo(d, x.due)),
  }));
  for (const x of c.certificates ?? []) {
    if (x.status !== "certified" || !x.payDue) continue;
    rows.push({
      item: `Payment of ${x.number}`,
      detail: formatMoney(x.net),
      actor: "Employer",
      due: x.payDue,
      ...standing(daysTo(d, x.payDue)),
    });
  }
  if (!c.deadlinesDue14.some((x) => x.ruleKey === "security.expiry")) {
    for (const s of c.securities ?? []) {
      if (s.status !== "active" || !s.expiresAt || s.daysToExpiry == null || s.daysToExpiry > 60) continue;
      rows.push({
        item: `${SECURITY_LABEL[s.kind] ?? "Security"} expires`,
        detail: `${wholeMoney(s.amount)}, ${s.issuer}`,
        actor: "Us",
        due: s.expiresAt,
        ...standing(s.daysToExpiry),
      });
    }
  }
  return rows.sort((a, b) => (a.due ?? "").localeCompare(b.due ?? ""));
}

export function contractTitle(lines: ContractLine[]): string {
  const past = lines.filter((l) => l.tone === "late").length;
  const soon = lines.filter((l) => l.tone === "soon").length;
  if (!past && !soon) return "Contract: nothing is due soon";
  const parts: string[] = [];
  if (past) parts.push(`${lowerFirst(countOf(past, "date has", "dates have"))} passed`);
  if (soon) parts.push(`${lowerFirst(countOf(soon, "is", "are"))} close`);
  return `Contract: ${parts.join(", ")}`;
}

export const MAX_RISKS = 5;
const DIARY_QUIET_DAYS = 14;
const CLOSED_PO = ["received", "cancelled", "rejected", "draft"];

/** Page 4: risks beyond the late tasks (page 2) and the decisions (page 1). */
export function riskLines(d: ProjectReportData): RiskLine[] {
  const out: RiskLine[] = [];
  const manager = d.project.manager ?? NOBODY;
  const add = (risk: string, effect: string, next: string, who = manager) =>
    out.push({ risk, effect, next, who });

  const incidents = (d.field.incidents ?? []).filter((i) => i.status !== "closed");
  if (incidents.length)
    add(
      `${countOf(incidents.length, "safety incident")} still open`,
      incidents.slice(0, 2).map((i) => i.title).join("; "),
      "Finish the investigation and close it out"
    );

  const c = d.contract;
  if (c?.claimsAtRisk)
    add(
      `${countOf(c.claimsAtRisk, "claim is", "claims are")} close to or past the time limit`,
      "Time and money may be lost",
      "Confirm that notice was given"
    );
  if (c && c.unpaidCertified > 0)
    add("Certified money is unpaid", `${wholeMoney(c.unpaidCertified)} is outstanding`, "Chase payment");

  for (const t of (d.schedule.atRisk ?? []).slice(0, 2))
    add(
      `${clip(t.title, 40)} is at risk`,
      t.risk?.note ?? (t.risk?.label === "Late delivery" ? "Its delivery is late" : "Flagged by the team"),
      "Agree a date for getting back on track",
      t.assignee ?? t.risk?.by ?? manager
    );

  const p = d.procurement;
  if (p.lateDeliveries.length) {
    const worst = p.lateDeliveries.reduce((a, b) => (b.daysLate > a.daysLate ? b : a));
    add(
      `${countOf(p.lateDeliveries.length, "delivery is", "deliveries are")} late`,
      `${worst.po} from ${worst.supplier} is ${plural(worst.daysLate, "day")} late`,
      "Get a new delivery date"
    );
  }

  const started = d.summary.pctComplete > 0 || d.schedule.overdue.length > 0;
  if (d.summary.taskCount && d.summary.pctComplete < 100 && started) {
    const lastLog = d.field.lastLogDate;
    if (!lastLog)
      add("No site diary is being kept", "Progress can’t be checked against site records", "Start a daily diary");
    else if (-daysTo(d, lastLog) > DIARY_QUIET_DAYS)
      add(
        "The site diary has stopped",
        `The last entry is from ${formatIsoDate(lastLog)}, so progress can’t be checked`,
        "Restart the diary and update open tasks"
      );
  }

  const behind = p.packages.filter((x) => x.overdueSteps > 0).sort((a, b) => b.overdueSteps - a.overdueSteps);
  if (behind.length) {
    const worst = behind[0]!;
    add(
      behind.length === 1 ? `${worst.title} is behind` : `${countOf(behind.length, "package is", "packages are")} behind`,
      `${behind.length === 1 ? "" : `${worst.title}: `}${plural(worst.overdueSteps, "step")} past the planned date${
        worst.task ? `; ${worst.task} needs it` : ""
      }`,
      worst.nextStep
        ? `Finish “${worst.nextStep.label}”${worst.nextStep.plannedEnd ? `, planned for ${formatIsoDate(worst.nextStep.plannedEnd)}` : ""}`
        : "Agree new dates"
    );
  }
  const undated = p.pos.filter((x) => !CLOSED_PO.includes(x.status) && !x.expected);
  if (undated.length)
    add(
      `${countOf(undated.length, "order has", "orders have")} no delivery date`,
      "A late delivery won’t show until the goods are needed",
      `Get dates for ${wholeMoney(undated.reduce((a, x) => a + x.total, 0))} of orders`
    );

  const overBudget = d.cost.lines.filter((l) => l.forecast > l.revised);
  if (overBudget.length)
    add(
      `${countOf(overBudget.length, "cost code is", "cost codes are")} forecast over budget`,
      `${wholeMoney(overBudget.reduce((a, l) => a + l.forecast - l.revised, 0))} more than the budget for ${
        overBudget.length === 1 ? overBudget[0]!.name : "those codes"
      }`,
      "Find savings or move budget"
    );
  return out;
}

/** Rows of the time chart, with how many days late each one is. */
export function scheduleRows(d: ProjectReportData): { rows: (GanttRowSnap & { daysLate: number })[]; more: number } {
  const source = d.schedule.outline ?? {
    rows: d.schedule.gantt.rows.slice(0, 12),
    more: Math.max(0, d.schedule.gantt.rows.length - 12) + d.schedule.gantt.hiddenCount,
  };
  return {
    more: source.more,
    rows: source.rows
      .filter((r) => r.start && r.end)
      .map((r) => {
        const done = r.progress >= 100 || ["done", "na", "cancelled"].includes(r.status);
        return { ...r, daysLate: done ? 0 : Math.max(0, -daysTo(d, r.end!)) };
      }),
  };
}

type Milestone = ProjectReportData["schedule"]["milestones"][number];

/**
 * The milestones worth a line: those still to come, soonest first, then the
 * latest missed. A date that passed unfinished is late even when nobody has
 * moved it, so it never counts as "On time".
 */
export function milestoneRows(d: ProjectReportData): { rows: (Milestone & { daysLate: number })[]; missed: number } {
  const open = d.schedule.milestones
    .filter((m) => m.title !== "Project completion" && m.date && !["done", "na", "cancelled"].includes(m.status))
    .map((m) => ({ ...m, daysLate: Math.max(0, -daysTo(d, m.date!)) }))
    .sort((a, b) => a.date!.localeCompare(b.date!));
  const missed = open.filter((m) => m.daysLate > 0);
  return { rows: [...open.filter((m) => !m.daysLate), ...missed.reverse()], missed: missed.length };
}

export type SiteItem = { item: string; state: string };

export function siteItems(d: ProjectReportData): SiteItem[] {
  const f = d.field;
  const ball = (who: string | null, due: string | null) =>
    [who ? `With ${who}` : "Nobody assigned", due ? dueText(d, due).replace(/^Was/, "was").replace(/^(\d)/, "due $1") : null]
      .filter(Boolean)
      .join(", ");
  const punch = f.punch.filter((x) => x.status !== "closed").reduce((a, x) => a + x.count, 0);
  const failed = f.inspections.find((x) => x.status === "fail")?.count ?? 0;
  return [
    ...f.openRfis.map((r) => ({ item: `${r.number} ${r.subject}`, state: `Unanswered. ${ball(r.ballInCourt, r.due)}` })),
    ...(f.pendingSubmittals ?? []).map((s) => ({ item: `${s.number} ${s.title}`, state: `In review. ${ball(s.ballInCourt, s.due)}` })),
    ...(punch ? [{ item: "Punch list", state: `${plural(punch, "item")} open` }] : []),
    ...(failed ? [{ item: "Inspections", state: `${failed} failed` }] : []),
  ];
}

export function diaryNote(d: ProjectReportData): string {
  const { logs, lastLogDate } = d.field;
  if (!logs.length)
    return lastLogDate
      ? `No site diary was kept in this period. The last is from ${formatIsoDate(lastLogDate)}.`
      : "No site diary has been kept.";
  const crew = Math.round(logs.reduce((a, l) => a + l.workforce, 0) / logs.length);
  return logs.length === 1
    ? `${logs[0]!.workforce} people were on site on ${formatIsoDate(logs[0]!.date)}, the only diary in this period.`
    : `${logs.length} site diaries in this period, with ${crew} people on site on average.`;
}
