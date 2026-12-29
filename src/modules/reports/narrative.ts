import { formatIsoDate, formatMoney } from "@/modules/reports/format";
import type { ProjectReportData } from "@/modules/reports/types";
import { CLOSE_REASON_LABEL } from "@/modules/tasks/episodes";

const HEALTH_WORD = {
  green: "on track",
  amber: "at risk",
  red: "delayed",
  na: "not rated",
} as const;

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Plain-language assessment generated from the report snapshot. Users edit
 * it per run; "Reset to generated" restores this text.
 */
export function generateNarrative(d: ProjectReportData): string {
  const s = d.summary;
  const paras: string[] = [];

  if (s.taskCount === 0) {
    paras.push(
      `${d.project.name} has no scheduled tasks yet, so progress, schedule variance and health cannot be assessed. Add tasks with start and finish dates to the schedule to enable this report.`
    );
  } else {
    const svText =
      s.svDays === 0
        ? "in line with the plan"
        : s.svDays < 0
          ? `about ${plural(-s.svDays, "day")} behind plan`
          : `about ${plural(s.svDays, "day")} ahead of plan`;
    paras.push(
      `As of ${formatIsoDate(d.asOf)}, ${d.project.name} is ${s.pctComplete}% complete against ${Math.round(s.plannedPct)}% planned (SPI ${s.spi.toFixed(2)}), ${svText}. Overall health is ${HEALTH_WORD[s.health]}: ${s.healthReasons.join("; ")}`.replace(/([^.])$/, "$1.")
    );
    const sched: string[] = [];
    if (d.schedule.overdue.length)
      sched.push(
        `${plural(d.schedule.overdue.length, "task")} overdue (${d.schedule.overdue
          .slice(0, 3)
          .map((t) => t.title)
          .join(", ")}${d.schedule.overdue.length > 3 ? ", …" : ""})`
      );
    if (d.schedule.atRisk?.length)
      sched.push(
        `${plural(d.schedule.atRisk.length, "task")} flagged at risk (${d.schedule.atRisk
          .slice(0, 3)
          .map((t) => t.title)
          .join(", ")}${d.schedule.atRisk.length > 3 ? ", …" : ""})`
      );
    const lateDeadlines = (d.schedule.deadlines ?? []).filter((x) => x.state === "late");
    if (lateDeadlines.length)
      sched.push(
        `${plural(lateDeadlines.length, "task")} late against ${
          lateDeadlines.length === 1 ? "its deadline" : "their deadlines"
        } (${lateDeadlines
          .slice(0, 3)
          .map((x) => x.title)
          .join(", ")}${lateDeadlines.length > 3 ? ", …" : ""})`
      );
    const behind = (d.schedule.recurring ?? []).filter((x) => x.overdue > 0);
    if (behind.length)
      sched.push(
        `${behind
          .slice(0, 2)
          .map((x) => `${x.title} has ${plural(x.overdue, "occurrence")} not done after ${x.overdue === 1 ? "its" : "their"} date`)
          .join("; ")}${behind.length > 2 ? `; ${plural(behind.length - 2, "more recurring task")} likewise` : ""}`
      );
    const pausedNow = (d.schedule.pauses ?? []).filter((x) => x.when !== "past");
    if (pausedNow.length)
      sched.push(
        `${plural(pausedNow.length, "pause")} in split tasks now or in the next three weeks (${pausedNow
          .slice(0, 3)
          .map((x) => `${x.title}: ${x.text.replace(/^Paused /, "")}`)
          .join("; ")}${pausedNow.length > 3 ? "; …" : ""})`
      );
    if (d.schedule.critical.length)
      sched.push(
        `the critical path runs through ${d.schedule.critical
          .slice(0, 4)
          .map((t) => t.title)
          .join(" → ")}${
          d.schedule.critical.length > 4
            ? ` and ${plural(d.schedule.critical.length - 4, "more task")}`
            : ""
        }`
      );
    if (d.schedule.lookahead.length)
      sched.push(
        `${plural(d.schedule.lookahead.length, "task")} in the next three weeks`
      );
    if (d.schedule.completedInPeriod?.length)
      sched.push(
        `${plural(d.schedule.completedInPeriod.length, "task")} completed or closed in the period`
      );
    if (d.schedule.peopleWorkload?.length) {
      const over = d.schedule.peopleWorkload.filter((p) => p.band === "over");
      sched.push(
        over.length
          ? `people workload: ${plural(over.length, "person", "people")} over capacity`
          : `people workload tracked for ${plural(d.schedule.peopleWorkload.length, "person", "people")}`
      );
    }
    if (d.schedule.finishBand) {
      const fb = d.schedule.finishBand;
      sched.push(
        `throughput finish band P50 ≈ ${fb.p50Weeks} week${fb.p50Weeks === 1 ? "" : "s"} (${formatIsoDate(fb.p50Date)}), P85 ≈ ${fb.p85Weeks} week${fb.p85Weeks === 1 ? "" : "s"} (${formatIsoDate(fb.p85Date)}) for ${plural(fb.remaining, "remaining task")}`
      );
    }
    if (d.schedule.interfaces?.length)
      sched.push(
        `${plural(d.schedule.interfaces.length, "interface link")} on a master (${d.schedule.interfaces
          .slice(0, 3)
          .map((l) => `${l.predTitle} ${l.label} ${l.succTitle}`)
          .join("; ")}${d.schedule.interfaces.length > 3 ? ", …" : ""})`
      );
    if (d.schedule.overallocation?.length)
      sched.push(
        `${plural(d.schedule.overallocation.length, "resource-day")} overallocated vs max units (display only, not levelling)`
      );
    if (d.schedule.whatIf?.count)
      sched.push(
        `what-if overlay “${d.schedule.whatIf.name}” on ${plural(d.schedule.whatIf.count, "task")} (stored dates unchanged)`
      );
    if (sched.length) paras.push(`Schedule: ${sched.join("; ")}.`);
  }

  const eps = d.episodes ?? [];
  if (eps.length) {
    const tasks = new Set(eps.map((e) => e.taskId)).size;
    const open = eps.filter((e) => e.open);
    const late = open.filter((e) => e.daysPast > 0);
    const closed = eps.filter((e) => !e.open);
    const bits = [`${plural(tasks, "task")} at risk or blocked during the period`];
    if (open.length) {
      bits.push(
        `${open.length} still open at its end${
          late.length
            ? `, ${late.length} past the back-on-track date (${late
                .slice(0, 3)
                .map((e) => `${e.title}, ${plural(e.daysPast, "day")}`)
                .join("; ")}${late.length > 3 ? "; …" : ""})`
            : ""
        }`
      );
    }
    if (closed.length) {
      bits.push(
        `${closed.length} ended (${closed
          .slice(0, 3)
          .map(
            (e) =>
              `${e.title} ${CLOSE_REASON_LABEL[e.closeReason ?? "on_track"]} on ${formatIsoDate(e.closedOn!)}`
          )
          .join("; ")}${closed.length > 3 ? "; …" : ""})`
      );
    }
    paras.push(`At risk and blocked: ${bits.join("; ")}. Each one is listed under Assessment and notes.`);
  }

  const c = d.cost;
  if (c.totals.revised > 0 || c.totals.actual > 0) {
    const used = s.budgetUsedPct == null ? "" : ` (${s.budgetUsedPct}% of budget)`;
    let text = `Cost: ${formatMoney(c.totals.actual)} spent to date${used} against a revised budget of ${formatMoney(c.totals.revised)}, with ${formatMoney(c.totals.committed)} committed on purchase orders.`;
    if (s.cpi != null)
      text += ` CPI is ${s.cpi.toFixed(2)}; estimate at completion ${formatMoney(c.evm.eac)} (variance ${formatMoney(c.evm.vac)}).`;
    else text += " No cost has been posted yet, so CPI is not meaningful.";
    if (c.periodSpend > 0) text += ` ${formatMoney(c.periodSpend)} was posted in this period.`;
    const pendingCo = c.changeOrders.filter((x) => x.status === "pending" || x.status === "draft");
    if (pendingCo.length)
      text += ` ${plural(pendingCo.length, "change order")} worth ${formatMoney(pendingCo.reduce((a, x) => a + x.amount, 0))} await a decision.`;
    const warn = c.warnings.filter((w) => w.severity === "warning").length;
    if (warn) text += ` ${plural(warn, "budget warning")} need attention.`;
    paras.push(text);
  } else {
    paras.push("Cost: no budget lines or cost entries have been recorded for this project.");
  }

  const p = d.procurement;
  const openPos = p.pos.filter((x) => !["received", "cancelled", "rejected"].includes(x.status));
  if (p.packages.length || p.pos.length) {
    const parts: string[] = [];
    if (p.packages.length)
      parts.push(
        `${plural(p.packages.length, "procurement package")} (${p.packages
          .map((x) => `${x.title}: ${x.currentPhase ?? "complete"}`)
          .join("; ")})`
      );
    if (p.pos.length) parts.push(`${plural(openPos.length, "open PO")} of ${p.pos.length}`);
    if (p.lateDeliveries.length) parts.push(`${plural(p.lateDeliveries.length, "late delivery", "late deliveries")}`);
    if (p.pendingApprovals.length) parts.push(`${plural(p.pendingApprovals.length, "approval")} pending`);
    paras.push(`Procurement: ${parts.join("; ")}.`);
  }

  const f = d.field;
  const n = (list: { status: string; count: number }[], ...st: string[]) =>
    list.filter((x) => st.includes(x.status)).reduce((a, x) => a + x.count, 0);
  const fieldParts = [
    `${plural(n(f.rfis, "open"), "open RFI")}`,
    `${plural(n(f.submittals, "submitted", "under_review", "revise_resubmit"), "submittal")} in review`,
    `${plural(n(f.punch, "open", "in_progress", "ready_for_inspection"), "open punch item")}`,
  ];
  const logText = f.logs.length
    ? ` ${plural(f.logs.length, "site diary")} this period, average workforce ${Math.round(
        f.logs.reduce((a, l) => a + l.workforce, 0) / f.logs.length
      )}, weather ${f.logs[0]!.weather}.`
    : ` No site diary was filed this period${f.lastLogDate ? ` (last on ${formatIsoDate(f.lastLogDate)})` : ""}.`;
  paras.push(`Field and quality: ${fieldParts.join(", ")}.${logText}`);

  if (d.contract) {
    const ct = d.contract;
    const bits = [
      `${plural(ct.claimsAtRisk, "claim")} at time-bar risk in the next 14 days`,
      `certified ${formatMoney(ct.certified)} vs paid ${formatMoney(ct.paid)}`,
      `retention held ${formatMoney(ct.retentionHeld)}`,
      `EOT granted ${plural(ct.eotDaysGranted, "day")}`,
    ];
    const stm = ct.statements?.length ?? 0;
    const ipc = ct.certificates?.length ?? 0;
    const vars = ct.variations?.length ?? 0;
    const secs = ct.securities?.length ?? 0;
    const clms = ct.claims?.length ?? 0;
    if (stm) bits.push(`${plural(stm, "Statement")}`);
    if (ipc) bits.push(`${plural(ipc, "payment certificate")}`);
    if (vars) bits.push(`${plural(vars, "variation")}`);
    if (secs) bits.push(`${plural(secs, "security", "securities")}`);
    if (clms) bits.push(`${plural(clms, "claim")} on the register`);
    const toc = ct.takingOver?.filter((e) => e.status === "issued").length ?? 0;
    const dnp = ct.dnp?.length ?? 0;
    if (toc) bits.push(`${plural(toc, "Taking-Over Certificate")} issued`);
    if (dnp) bits.push(`${plural(dnp, "DNP clock")} running`);
    paras.push(`Contract (${ct.reference}, our side ${ct.ourSide}): ${bits.join("; ")}.`);
  }

  const top = d.risks.filter((r) => r.severity === "high").slice(0, 3);
  const openActions = d.actionItems.filter((a) => a.open).length;
  if (top.length || openActions) {
    const bits: string[] = [];
    if (top.length) bits.push(`top risks are ${top.map((r) => r.title).join("; ")}`);
    if (openActions) bits.push(`${plural(openActions, "meeting action item")} remain open`);
    paras.push(`Risks and actions: ${bits.join(", and ")}.`);
  }

  return paras.join("\n\n");
}
