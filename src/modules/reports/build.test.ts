import { describe, expect, it } from "vitest";

import { DEMO_PROJECT_ID, ensureDemoFidicContract, ensureDemoSeed } from "@/lib/demo/seed";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { ensureBudgetLedger, projectLedger } from "@/modules/budget/ledger";
import { createProjectFromWizard } from "@/modules/projects/store";
import { buildProjectReport, weekOf } from "@/modules/reports/build";
import { reportTableCsv } from "@/modules/reports/csv";
import { renderReportEmailHtml } from "@/modules/reports/email";
import { generateNarrative } from "@/modules/reports/narrative";
import { addInterfaceLink, createMaster } from "@/modules/schedule/master-store";
import { createTask, listTasks, updateTask } from "@/modules/tasks/store";

const period = { from: "2026-11-16", to: "2026-11-22" };
const now = new Date("2026-11-25T12:00:00Z");

describe("project report", () => {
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
