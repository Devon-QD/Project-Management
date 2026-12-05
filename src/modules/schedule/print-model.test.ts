import { describe, expect, it } from "vitest";

import { createProjectFromWizard } from "@/modules/projects/store";
import { isoToDay } from "@/modules/schedule/gantt-model";
import { printLayout } from "@/modules/schedule/print-layout";
import { printRange, printRows } from "@/modules/schedule/print-model";
import { defaultViewSettings, type GanttViewSettings } from "@/modules/schedule/view-settings";
import { createTask, listTasks } from "@/modules/tasks/store";

function seed() {
  const { project } = createProjectFromWizard({
    org_id: "org-print",
    name: `Print ${Math.random().toString(36).slice(2, 8)}`,
    creator: { id: "user-print", name: "Pat" },
  });
  const base = { org_id: project.org_id, project_id: project.id };
  const sub = createTask({ ...base, title: "Substructure", start_date: "2026-03-02", end_date: "2026-04-24" });
  const piles = createTask({
    ...base,
    title: "Piling",
    parent_id: sub.id,
    start_date: "2026-03-02",
    end_date: "2026-03-27",
  });
  const caps = createTask({
    ...base,
    title: "Pile caps",
    parent_id: sub.id,
    start_date: "2026-03-30",
    end_date: "2026-04-24",
    assignee_id: "user-print",
    assignee_name: "Pat",
  });
  const roof = createTask({ ...base, title: "Roof", start_date: "2026-08-03", end_date: "2026-09-25" });
  return { project, tasks: listTasks(project.id), ids: { sub, piles, caps, roof } };
}

const today = isoToDay("2026-03-16");

describe("applying a view to the printout", () => {
  it("the default view prints the whole outline, expanded", () => {
    const { tasks } = seed();
    const rows = printRows({ tasks, settings: defaultViewSettings(), today, critical: () => false });
    expect(rows.map((r) => r.task.title)).toEqual(["Substructure", "Piling", "Pile caps", "Roof"]);
    const range = printRange(rows, defaultViewSettings(), today);
    expect(range.start).toBeLessThanOrEqual(isoToDay("2026-03-02"));
    expect(range.end).toBeGreaterThanOrEqual(isoToDay("2026-09-25"));
  });

  it("a filtered view keeps matches and their parents", () => {
    const { tasks, ids } = seed();
    const critical: GanttViewSettings = { ...defaultViewSettings(), filter: "critical" };
    const rows = printRows({ tasks, settings: critical, today, critical: (id) => id === ids.caps.id });
    expect(rows.map((r) => r.task.title)).toEqual(["Substructure", "Pile caps"]);
    const mine: GanttViewSettings = { ...defaultViewSettings(), filter: "mine" };
    expect(
      printRows({ tasks, settings: mine, today, critical: () => false, actorId: "user-print" }).map(
        (r) => r.task.title
      )
    ).toEqual(["Substructure", "Pile caps"]);
    const crew: GanttViewSettings = { ...defaultViewSettings(), filter: "res:crane" };
    expect(
      printRows({
        tasks,
        settings: crew,
        today,
        critical: () => false,
        resourceTasks: { crane: [ids.roof.id] },
      }).map((r) => r.task.title)
    ).toEqual(["Roof"]);
  });

  it("a lookahead view prints the next 21 days from the data date", () => {
    const { tasks } = seed();
    const look: GanttViewSettings = { ...defaultViewSettings(), horizon: "lookahead", zoom: "day" };
    const rows = printRows({ tasks, settings: look, today, critical: () => false });
    expect(rows.map((r) => r.task.title)).not.toContain("Roof");
    expect(printRange(rows, look, today)).toEqual({ start: today, end: today + 20 });
  });

  it("a date window sets the printed dates and the pages across", () => {
    const { tasks } = seed();
    const win: GanttViewSettings = {
      ...defaultViewSettings(),
      zoom: "day",
      window: { from: "2026-03-01", to: "2026-04-30" },
    };
    const rows = printRows({ tasks, settings: win, today, critical: () => false });
    expect(rows).toHaveLength(4);
    const range = printRange(rows, win, today);
    expect(range).toEqual({ start: isoToDay("2026-03-01"), end: isoToDay("2026-04-30") });
    const fit = printLayout({ paper: "a3", rowCount: rows.length, range, zoom: win.zoom, fit: true, columns: win.columns });
    expect(fit.pageCount).toBe(1);
    // Day zoom at its own scale: 61 days need more than one A3 across.
    const natural = printLayout({ paper: "a3", rowCount: rows.length, range, zoom: win.zoom, fit: false, columns: win.columns });
    expect(natural.pagesAcross).toBeGreaterThan(1);
    expect(natural.pageCount).toBe(natural.pagesAcross);
  });
});
