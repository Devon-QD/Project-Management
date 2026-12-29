import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { DEMO_PROJECT_ID, ensureDemoFidicContract, ensureDemoSeed } from "@/lib/demo/seed";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { ensureBudgetLedger } from "@/modules/budget/ledger";
import { createProjectFromWizard } from "@/modules/projects/store";
import {
  contractLines,
  decisions,
  headline,
  lateWork,
  milestoneRows,
  moneyTitle,
  riskLines,
  scheduleRows,
  timeTitle,
  trustNote,
} from "@/modules/reports/brief";
import { buildProjectReport, outlineRows } from "@/modules/reports/build";
import { deadlineLabel, formatDate, formatIsoDate, formatMoney } from "@/modules/reports/format";
import { listTasks } from "@/modules/tasks/store";
import type { GanttRowSnap, ProjectReportData } from "@/modules/reports/types";

const now = new Date("2026-12-29T12:00:00Z");
const period = { from: "2026-01-06", to: "2026-12-29" };

describe("the four-page report", () => {
  let d: ProjectReportData;
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"], now });
    ensureDemoSeed();
    ensureDemoFidicContract();
    ensureBudgetLedger();
    d = buildProjectReport({ projectId: DEMO_PROJECT_ID, period, generatedBy: "Tester", now });
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("answers first: how much is done, and that the finish can't be trusted", () => {
    expect(headline(d)).toMatch(
      /^The work is \d+% done and the plan says \d+%\. Five tasks have passed their finish dates and need new ones, so the planned finish of 20 Jan 2027 can’t be relied on\.$/
    );
    expect(trustNote(d)[1]).toBe("The planned finish of 20 Jan 2027 is set by “Track payment received”.");
  });

  it("names the task that holds up the rest, and lists it first", () => {
    const late = lateWork(d);
    expect(late.map((t) => t.title)).toEqual(["Strip-out", "Structural works", "MEP first fix", "Finishes", "Handover"]);
    expect(late[0]).toMatchObject({ holdsUp: 4, waitingOn: [], assignee: "Sara Site" });
    expect(late[1]!.waitingOn).toEqual(["Strip-out"]);
    expect(timeTitle(d).title).toBe("Strip-out is holding up four other tasks");
  });

  it("keeps contract tasks with the contract, and never starts a task after it finishes", () => {
    const task = d.schedule.overdue.find((t) => t.title.startsWith("Price variation"))!;
    expect(task.contractTask).toBe(true);
    const stored = listTasks(DEMO_PROJECT_ID).find((t) => t.title === task.title)!;
    expect(stored.start_date! <= stored.end_date!).toBe(true);
    for (const t of [...d.schedule.critical, ...d.schedule.overdue, ...d.schedule.gantt.rows])
      expect((t.start ?? "") <= (t.end ?? "~"), t.title).toBe(true);
    expect(scheduleRows(d).rows.map((r) => r.title)).not.toContain(task.title);
  });

  it("asks for decisions in plain words", () => {
    const list = decisions(d);
    expect(list[0]).toMatchObject({ what: "Replan 5 late tasks", who: "Kevin Ramdial", late: true });
    expect(list[0]!.why).toMatch(/^Strip-out is 40% done and 4 tasks wait on it$/);
    const variation = list.filter((x) => x.what.includes("VAR-001"));
    expect(variation).toEqual([
      expect.objectContaining({ what: "Variation proposal for VAR-001", due: "Was due 9 Dec 2026" }),
    ]);
    expect(list.some((x) => x.what === "Renew the performance security")).toBe(true);
  });

  it("lists contract dates with who acts and how they stand", () => {
    const lines = contractLines(d);
    expect(lines[0]).toMatchObject({ item: "Variation proposal", actor: "Us", standing: "20 days past", tone: "late" });
    expect(lines[1]).toMatchObject({ item: "Payment certificate", actor: "Engineer", standing: "6 days past" });
    expect(lines.at(-1)).toMatchObject({ item: "Performance security expires", standing: "17 days left", tone: "soon" });
  });

  it("says what the money means and what else could go wrong", () => {
    expect(moneyTitle(d)).toMatchObject({ title: "Spending is ahead of the work done" });
    expect(moneyTitle(d).sub).toContain("The forecast is TT$10,000 over budget.");
    const risks = riskLines(d).map((r) => r.risk);
    expect(risks).toContain("The site diary has stopped");
    expect(risks).toContain("Three orders have no delivery date");
    expect(risks.some((r) => /overdue|Strip-out/.test(r))).toBe(false);
  });

  it("works on a report saved before these facts were kept", () => {
    const old = structuredClone(d);
    delete old.schedule.outline;
    delete old.schedule.planFinish;
    for (const t of old.schedule.overdue) {
      delete t.assignee;
      delete t.contractTask;
      delete t.waitingOn;
      delete t.holdsUp;
    }
    expect(headline(old)).toContain("20 Jan 2027");
    expect(timeTitle(old).title).toBe("Seven tasks are late");
    expect(scheduleRows(old).rows.length).toBeGreaterThan(0);
    expect(decisions(old)[0]!.what).toBe("Replan 7 late tasks");
  });

  it("makes no claims about an empty project", () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      code: "BRIEF-0",
      name: "Empty brief",
      creator: { id: "u1", name: "Tester" },
    });
    const e = buildProjectReport({ projectId: project.id, period, generatedBy: "Tester", now });
    expect(headline(e)).toBe("No work has been scheduled yet, so progress can’t be measured.");
    expect(timeTitle(e).title).toBe("There is no schedule yet");
    expect(moneyTitle(e).title).toBe("No budget or spending is recorded");
    expect([decisions(e), riskLines(e), contractLines(e), trustNote(e)]).toEqual([[], [], [], []]);
  });

  it("does not doubt the finish when nothing is late", () => {
    const fine = structuredClone(d);
    fine.schedule.overdue = [];
    fine.summary.pctComplete = 84;
    fine.schedule.planFinish = { date: "2027-05-20", title: "Handover" };
    fine.contract!.currentCompletion = "2027-05-27";
    expect(headline(fine)).toBe(
      "The work is 84% done, in line with the plan. The planned finish is 20 May 2027, 7 days before the contract date."
    );
  });

  it("lists milestones still to come and counts the missed ones", () => {
    const p = structuredClone(d);
    const m = (title: string, date: string, status: string) => ({ title, date, baselineDate: date, varianceDays: 0, status });
    p.asOf = "2026-12-29T12:00:00Z";
    p.schedule.milestones = [
      m("Award", "2026-04-23", "done"),
      m("Drawings", "2026-06-26", "todo"),
      m("Roof on", "2027-02-01", "todo"),
      m("Slab", "2027-01-05", "todo"),
      m("Project completion", "2026-01-01", "8% complete"),
    ];
    const { rows, missed } = milestoneRows(p);
    expect(rows.map((r) => [r.title, r.daysLate])).toEqual([["Slab", 0], ["Roof on", 0], ["Drawings", 186]]);
    expect(missed).toBe(1);
  });

  it("shows a large schedule by its phases", () => {
    const row = (id: number, depth: number) => ({ id: String(id), title: `R${id}`, depth }) as GanttRowSnap;
    const rows = [row(0, 0), ...Array.from({ length: 14 }, (_, i) => [row(100 + i, 1), row(200 + i, 2)]).flat()];
    const out = outlineRows(rows);
    expect(out.rows).toHaveLength(12);
    expect(out.rows.every((r) => r.depth === 1)).toBe(true);
    expect(out.more).toBe(2);
  });
});

describe("report formats", () => {
  it("writes one date style and puts the minus sign first", () => {
    expect(formatIsoDate("2026-12-29")).toBe("29 Dec 2026");
    expect(formatDate("2026-12-29T02:00:00Z")).toBe("28 Dec 2026");
    expect(formatDate("2026-12-29T14:05:00Z", { withTime: true })).toMatch(/^29 Dec 2026, 10:05/);
    expect(formatMoney(-591971.63)).toBe("-TT$591,971.63");
    expect(formatMoney(5)).toBe("TT$5.00");
  });

  it("never prints a deadline's code", () => {
    expect(deadlineLabel("variation.proposal.contractor")).toBe("Variation proposal");
    expect(deadlineLabel("some.new_rule")).toBe("Some new rule");
  });
});
