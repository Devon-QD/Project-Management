import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { DEMO_PROJECT_ID, ensureDemoFidicContract, ensureDemoSeed } from "@/lib/demo/seed";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { ensureBudgetLedger, projectLedger } from "@/modules/budget/ledger";
import { createProjectFromWizard } from "@/modules/projects/store";
import {
  buildProjectReport,
  taskCompletedOn,
  weekOf,
} from "@/modules/reports/build";
import { csvTablesFor } from "@/modules/reports/coverage";
import { reportTableCsv } from "@/modules/reports/csv";
import { renderReportEmailHtml } from "@/modules/reports/email";
import { generateNarrative } from "@/modules/reports/narrative";
import { addInterfaceLink, createMaster } from "@/modules/schedule/master-store";
import {
  createTask,
  listTasks,
  recordTaskStatusChange,
  updateTask,
} from "@/modules/tasks/store";

const period = { from: "2026-11-16", to: "2026-11-22" };
const now = new Date("2026-11-25T12:00:00Z");

describe("project report", () => {
  // The demo project is dated from today, so "today" must match the report's day.
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"], now });
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("builds from live stores: % complete matches the S-curve, cost matches the ledger", () => {
    ensureDemoSeed();
    ensureDemoFidicContract();
    ensureBudgetLedger();
    const d = buildProjectReport({ projectId: DEMO_PROJECT_ID, period, generatedBy: "Tester", now });
    expect(d.contract?.eot?.some((r) => r.daysGranted === 21)).toBe(true);
    expect(d.asOf).toBe("2026-11-25");
    const last = d.schedule.curve.filter((p) => p.actual != null).at(-1)!;
    expect(Math.round(last.actual!)).toBe(d.summary.pctComplete);
    expect(d.cost.totals.actual).toBe(projectLedger(DEMO_PROJECT_ID).totals.actual);
    expect(d.procurement.packages.length).toBeGreaterThan(0);
    expect(d.procurement.packages[0]!.phases.map((p) => p.id)).toEqual(["A", "B", "C", "D", "E", "F", "G", "H"]);
    expect(generateNarrative(d)).toMatch(/complete/);
  });

  it("rates an empty project n/a instead of delayed", () => {
    const { project: p } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      code: "EMPTY-T",
      name: "Empty <b>test</b>",
      creator: { id: "u1", name: "Tester" },
    });
    const d = buildProjectReport({ projectId: p.id, period, generatedBy: "Tester", now });
    expect(d.summary.health).toBe("na");
    expect(d.schedule.curve).toEqual([]);
    const mail = renderReportEmailHtml(d, { narrative: "<script>x</script>", reportUrl: "http://x/?a=1&b=2" });
    expect(mail).not.toContain("<b>test</b>");
    expect(mail).not.toContain("<script>");
    expect(mail).toContain("a=1&amp;b=2");
    expect(reportTableCsv(d, "tasks").split("\r\n")[0]).toMatch(/^"WBS"/);
  });

  it("computes ISO week periods", () => {
    expect(weekOf("2026-11-25")).toEqual({ from: "2026-11-23", to: "2026-11-29" });
  });

  it("lists at-risk tasks from the live flag without changing dates", () => {
    ensureDemoSeed();
    const task = listTasks(DEMO_PROJECT_ID).find(
      (t) => t.status !== "done" && t.status !== "na" && t.status !== "cancelled"
    );
    expect(task).toBeTruthy();
    const before = { start: task!.start_date, end: task!.end_date, pct: task!.progress };
    updateTask(task!.id, { at_risk: true });
    const d = buildProjectReport({ projectId: DEMO_PROJECT_ID, period, generatedBy: "Tester", now });
    expect(d.schedule.atRisk?.some((t) => t.title === task!.title)).toBe(true);
    expect(generateNarrative(d)).toMatch(/at risk/);
    expect(reportTableCsv(d, "tasks")).toMatch(/At risk/);
    const after = listTasks(DEMO_PROJECT_ID).find((t) => t.id === task!.id)!;
    expect(after.start_date).toBe(before.start);
    expect(after.end_date).toBe(before.end);
    expect(after.progress).toBe(before.pct);
  });

  it("lists people workload from estimate_hours vs capacity for the period", () => {
    const { project: p } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      code: "WL-RPT",
      name: "Workload report",
      creator: { id: "u-wl", name: "Workload Owner" },
    });
    const task = createTask({
      org_id: DEMO_ORG_ID,
      project_id: p.id,
      title: "Formwork",
      start_date: "2026-11-16",
      end_date: "2026-11-20",
      assignee_id: "u-wl",
      assignee_name: "Workload Owner",
    });
    updateTask(task.id, { estimate_hours: 24 });
    const d = buildProjectReport({
      projectId: p.id,
      period,
      generatedBy: "Tester",
      now,
    });
    expect(d.schedule.peopleWorkload?.length).toBeGreaterThan(0);
    const row = d.schedule.peopleWorkload!.find(
      (r) => r.personName === "Workload Owner"
    );
    expect(row?.loadHours).toBeGreaterThan(0);
    expect(row?.capacityHours).toBeGreaterThan(0);
    expect(generateNarrative(d)).toMatch(/people workload/i);
    expect(reportTableCsv(d, "people_workload")).toMatch(/Workload Owner/);
    expect(csvTablesFor(d).map((t) => t.key)).toContain("people_workload");
  });

  it("lists tasks completed or closed in the report period only", () => {
    const { project: p } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      code: "DONE-RPT",
      name: "Completed period",
      creator: { id: "u1", name: "Tester" },
    });
    const inPeriod = createTask({
      org_id: DEMO_ORG_ID,
      project_id: p.id,
      title: "Pour completed",
      start_date: "2026-11-10",
      end_date: "2026-11-18",
      actual_finish: "2026-11-18",
      status: "done",
      progress: 100,
    });
    const closedIn = createTask({
      org_id: DEMO_ORG_ID,
      project_id: p.id,
      title: "Cancelled in week",
      start_date: "2026-11-10",
      end_date: "2026-11-19",
      actual_finish: "2026-11-19",
      status: "cancelled",
    });
    const outside = createTask({
      org_id: DEMO_ORG_ID,
      project_id: p.id,
      title: "Old finish",
      start_date: "2026-10-01",
      end_date: "2026-10-10",
      actual_finish: "2026-10-10",
      status: "done",
      progress: 100,
    });
    expect(taskCompletedOn(inPeriod, [])).toBe("2026-11-18");
    const d = buildProjectReport({
      projectId: p.id,
      period,
      generatedBy: "Tester",
      now,
    });
    const titles = (d.schedule.completedInPeriod ?? []).map((t) => t.title);
    expect(titles).toContain("Pour completed");
    expect(titles).toContain("Cancelled in week");
    expect(titles).not.toContain("Old finish");
    expect(generateNarrative(d)).toMatch(/completed or closed/);
    expect(reportTableCsv(d, "completed_in_period")).toMatch(/Pour completed/);
    expect(closedIn.id).toBeTruthy();
    expect(outside.id).toBeTruthy();
  });

  it("includes Insights P50/P85 finish band when history and backlog exist", () => {
    const { project: p } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      code: "FB-OK",
      name: "Finish band ok",
      creator: { id: "u1", name: "Tester" },
    });
    createTask({
      org_id: DEMO_ORG_ID,
      project_id: p.id,
      title: "Still open",
      start_date: "2026-11-20",
      end_date: "2026-12-10",
      status: "todo",
    });
    // ≥4 Monday weeks of status-event history before asOf, with throughput.
    const doneDays = [
      "2026-10-20",
      "2026-10-27",
      "2026-11-03",
      "2026-11-10",
      "2026-11-17",
    ];
    for (const iso of doneDays) {
      const t = createTask({
        org_id: DEMO_ORG_ID,
        project_id: p.id,
        title: `Done ${iso}`,
        start_date: iso,
        end_date: iso,
        status: "todo",
      });
      recordTaskStatusChange({
        task: t,
        from_status: "todo",
        to_status: "done",
        changed_at: `${iso}T12:00:00.000Z`,
      });
      updateTask(t.id, {
        status: "done",
        progress: 100,
        actual_finish: iso,
      });
    }
    const d = buildProjectReport({
      projectId: p.id,
      period,
      generatedBy: "Tester",
      now,
    });
    expect(d.schedule.finishBand).toBeTruthy();
    expect(d.schedule.finishBand!.remaining).toBeGreaterThan(0);
    expect(d.schedule.finishBand!.p50Date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(d.schedule.finishBand!.p85Date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(generateNarrative(d)).toMatch(/P50/);
  });

  it("omits Insights finish band when throughput history is insufficient", () => {
    const { project: p } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      code: "FB-EMPTY",
      name: "Finish band empty",
      creator: { id: "u1", name: "Tester" },
    });
    createTask({
      org_id: DEMO_ORG_ID,
      project_id: p.id,
      title: "Brand new",
      start_date: "2026-11-20",
      end_date: "2026-11-25",
      status: "todo",
    });
    const d = buildProjectReport({
      projectId: p.id,
      period,
      generatedBy: "Tester",
      now,
    });
    expect(d.schedule.finishBand).toBeNull();
    expect(generateNarrative(d)).not.toMatch(/P50/);
  });

  it("lists master interface links without copying tasks or moving dates", () => {
    const a = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "Report iface A",
      creator: { id: "u1", name: "Tester" },
    }).project;
    const b = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "Report iface B",
      creator: { id: "u1", name: "Tester" },
    }).project;
    const p = createTask({
      org_id: DEMO_ORG_ID,
      project_id: a.id,
      title: "Commencement",
      start_date: "2026-03-01",
      end_date: "2026-03-10",
    });
    const s = createTask({
      org_id: DEMO_ORG_ID,
      project_id: b.id,
      title: "Site setup",
      start_date: "2026-03-08",
      end_date: "2026-03-12",
    });
    const master = createMaster({
      org_id: DEMO_ORG_ID,
      name: "Report interfaces",
      created_by: "u1",
      members: [{ project_id: a.id }, { project_id: b.id }],
    });
    const added = addInterfaceLink({
      master_id: master.id,
      pred_task_id: p.id,
      succ_task_id: s.id,
      type: "FS",
      lag_days: 2,
    });
    expect(added.ok).toBe(true);
    const d = buildProjectReport({ projectId: b.id, period, generatedBy: "Tester", now });
    expect(d.schedule.interfaces?.some((l) => l.label === "FS+2d")).toBe(true);
    expect(generateNarrative(d)).toMatch(/interface link/);
    expect(reportTableCsv(d, "interfaces")).toMatch(/FS\+2d/);
    const after = listTasks(b.id).find((t) => t.id === s.id)!;
    expect(after.start_date).toBe("2026-03-08");
    expect(after.end_date).toBe("2026-03-12");
  });
});
