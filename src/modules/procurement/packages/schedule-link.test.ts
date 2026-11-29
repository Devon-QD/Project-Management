import { describe, expect, it } from "vitest";

import { weightedPctExact } from "@/lib/schedule/progress";
import { DEMO_ORG_ID } from "@/lib/permissions";
import {
  completeMatchingScheduleTasks,
  matchScheduleTasks,
  naMatchingScheduleTasks,
  reopenMatchingScheduleTasks,
} from "@/modules/procurement/packages/schedule-link";
import { createPackage } from "@/modules/procurement/packages/store";
import { createProjectFromWizard } from "@/modules/projects/store";
import { createTask, listTasks } from "@/modules/tasks/store";
import { rollupTasks } from "@/modules/schedule/gantt-model";

function fixture() {
  const { project } = createProjectFromWizard({
    org_id: DEMO_ORG_ID,
    name: "Schedule link probe",
    code: `SL-${Date.now().toString(36)}`,
    creator: { id: "user-1", name: "Pat Manager" },
  });
  const linked = createTask({
    org_id: DEMO_ORG_ID,
    project_id: project.id,
    title: "Linked delivery leaf",
    start_date: "2026-01-09",
    end_date: "2026-01-12",
    progress: 0,
  });
  const named = createTask({
    org_id: DEMO_ORG_ID,
    project_id: project.id,
    title: "Issue / advertise",
    start_date: "2026-02-02",
    end_date: "2026-02-03",
    progress: 10,
  });
  const wbs = createTask({
    org_id: DEMO_ORG_ID,
    project_id: project.id,
    title: "Tender window",
    wbs_code: "C.2",
    start_date: "2026-02-04",
    end_date: "2026-02-06",
    progress: 0,
  });
  const opening = createTask({
    org_id: DEMO_ORG_ID,
    project_id: project.id,
    title: "Opening record",
    wbs_code: "d_opening",
    start_date: "2026-02-09",
    end_date: "2026-02-09",
    progress: 0,
  });
  const other = createTask({
    org_id: DEMO_ORG_ID,
    project_id: project.id,
    title: "Finishes",
    start_date: "2026-03-01",
    end_date: "2026-03-10",
    progress: 0,
  });
  const pkg = createPackage({
    org_id: DEMO_ORG_ID,
    project_id: project.id,
    title: "QA steel",
    task_id: linked.id,
  });
  return { project, pkg, linked, named, wbs, opening, other };
}

describe("matchScheduleTasks", () => {
  it("matches by name and WBS and does not invent tasks", () => {
    const { pkg, named, wbs, other } = fixture();
    const hits = matchScheduleTasks({
      pkg,
      doneStepKeys: ["c_issue", "c_tender"],
      includePhaseLevel: true,
      includePackageLink: true,
    });
    const ids = hits.map((h) => h.id);
    expect(ids).toEqual(expect.arrayContaining([named.id, wbs.id]));
    expect(ids).not.toContain(other.id);
    expect(hits.find((h) => h.id === named.id)?.reason).toBe("name");
    expect(hits.find((h) => h.id === wbs.id)?.reason).toBe("wbs");
  });

  it("falls back to the package link only when nothing matched by name/WBS", () => {
    const { pkg, linked } = fixture();
    const none = matchScheduleTasks({
      pkg,
      doneStepKeys: ["g_prep"],
      includePhaseLevel: true,
      includePackageLink: false,
    });
    expect(none).toEqual([]);

    const fallback = matchScheduleTasks({
      pkg,
      doneStepKeys: ["g_prep"],
      includePhaseLevel: true,
      includePackageLink: true,
    });
    expect(fallback).toEqual([
      { id: linked.id, title: linked.title, reason: "link" },
    ]);
  });

  it("per-item Done matches the step, not the whole phase parent name", () => {
    const { pkg, opening, named } = fixture();
    const hits = matchScheduleTasks({
      pkg,
      doneStepKeys: ["d_opening"],
      includePhaseLevel: false,
      includePackageLink: false,
    });
    expect(hits.map((h) => h.id)).toEqual([opening.id]);
    expect(hits.map((h) => h.id)).not.toContain(named.id);
  });
});

describe("completeMatchingScheduleTasks", () => {
  it("sets matched leaves to 100% Done and updates Gantt rollup + calendar-day project %", () => {
    const { project, pkg, named, wbs, other, linked } = fixture();
    const before = weightedPctExact(listTasks(project.id));

    const res = completeMatchingScheduleTasks({
      pkg,
      doneStepKeys: ["c_issue", "c_tender", "c_addenda"],
      includePhaseLevel: true,
      includePackageLink: true,
      asOf: "2026-02-10",
    });
    expect(res.completed.map((c) => c.id).sort()).toEqual(
      [named.id, wbs.id].sort()
    );
    expect(res.completed.map((c) => c.id)).not.toContain(linked.id);

    const afterNamed = listTasks(project.id).find((t) => t.id === named.id)!;
    const afterWbs = listTasks(project.id).find((t) => t.id === wbs.id)!;
    const afterOther = listTasks(project.id).find((t) => t.id === other.id)!;
    expect(afterNamed.status).toBe("done");
    expect(afterNamed.progress).toBe(100);
    expect(afterNamed.actual_finish).toBe("2026-02-10");
    expect(afterNamed.start_date).toBe("2026-02-02");
    expect(afterNamed.end_date).toBe("2026-02-03");
    expect(afterWbs.status).toBe("done");
    expect(afterWbs.progress).toBe(100);
    expect(afterOther.status).toBe("todo");
    expect(afterOther.progress).toBe(0);

    const after = weightedPctExact(listTasks(project.id));
    expect(after).toBeGreaterThan(before);

    const rolled = rollupTasks(listTasks(project.id));
    expect(rolled.get(named.id)?.progress).toBe(100);
    expect(rolled.get(other.id)?.progress).toBe(0);
  });

  it("weights project % by calendar days (Fri–Mon is 4 days, not 2 working days)", () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "Calendar weight probe",
      code: `CAL-${Date.now().toString(36)}`,
      creator: { id: "user-1", name: "Pat Manager" },
    });
    const weekend = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Issue / advertise",
      start_date: "2026-01-09",
      end_date: "2026-01-12",
      progress: 0,
    });
    const weekday = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Other leaf",
      start_date: "2026-01-13",
      end_date: "2026-01-13",
      progress: 0,
    });
    const pkg = createPackage({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Cal pkg",
    });
    completeMatchingScheduleTasks({
      pkg,
      doneStepKeys: ["c_issue"],
      includePhaseLevel: false,
      includePackageLink: false,
    });
    expect(listTasks(project.id).find((t) => t.id === weekend.id)?.progress).toBe(
      100
    );
    expect(listTasks(project.id).find((t) => t.id === weekday.id)?.progress).toBe(
      0
    );
    // 4 calendar days at 100% + 1 day at 0% = 80%
    expect(weightedPctExact(listTasks(project.id))).toBe(80);
  });

  it("sets matched leaves to N/A without counting them as incomplete", () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "N/A schedule probe",
      code: `NA-${Date.now().toString(36)}`,
      creator: { id: "user-1", name: "Pat Manager" },
    });
    const done = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Issue / advertise",
      start_date: "2026-01-09",
      end_date: "2026-01-12",
      progress: 0,
    });
    const naTask = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Clarifications / addenda",
      start_date: "2026-01-09",
      end_date: "2026-01-12",
      progress: 0,
    });
    const open = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Unrelated civil",
      start_date: "2026-01-09",
      end_date: "2026-01-12",
      progress: 0,
    });
    const pkg = createPackage({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "NA pkg",
    });
    completeMatchingScheduleTasks({
      pkg,
      doneStepKeys: ["c_issue"],
    });
    const applied = naMatchingScheduleTasks({
      pkg,
      doneStepKeys: ["c_addenda"],
    });
    expect(applied.applied.map((a) => a.id)).toEqual([naTask.id]);
    expect(listTasks(project.id).find((t) => t.id === naTask.id)).toMatchObject({
      status: "na",
      start_date: "2026-01-09",
      end_date: "2026-01-12",
    });
    expect(listTasks(project.id).find((t) => t.id === done.id)?.status).toBe(
      "done"
    );
    expect(listTasks(project.id).find((t) => t.id === open.id)?.status).toBe(
      "todo"
    );
    // 4 calendar days @ 100% + 4 N/A excluded + 4 @ 0% = 50%
    expect(weightedPctExact(listTasks(project.id))).toBe(50);
  });

  it("is a no-op when no existing task matches", () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "No match probe",
      code: `NM-${Date.now().toString(36)}`,
      creator: { id: "user-1", name: "Pat Manager" },
    });
    const leftover = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Unrelated civil",
      progress: 25,
    });
    const pkg = createPackage({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Orphan pkg",
    });
    const before = listTasks(project.id).length;
    const res = completeMatchingScheduleTasks({
      pkg,
      doneStepKeys: ["c_issue"],
      includePhaseLevel: true,
      includePackageLink: true,
    });
    expect(res.completed).toEqual([]);
    expect(listTasks(project.id)).toHaveLength(before);
    expect(listTasks(project.id).find((t) => t.id === leftover.id)?.progress).toBe(
      25
    );
  });
});

describe("reopenMatchingScheduleTasks", () => {
  it("reopens Done leaves that were synced from Mark phase complete", () => {
    const { project, pkg, named, wbs, other } = fixture();
    completeMatchingScheduleTasks({
      pkg,
      doneStepKeys: ["c_issue", "c_tender", "c_addenda"],
      includePhaseLevel: true,
      includePackageLink: true,
      asOf: "2026-02-10",
    });
    const res = reopenMatchingScheduleTasks({
      pkg,
      doneStepKeys: ["c_issue", "c_tender", "c_addenda"],
      includePhaseLevel: true,
      includePackageLink: true,
    });
    expect(res.reopened.map((r) => r.id).sort()).toEqual(
      [named.id, wbs.id].sort()
    );
    expect(listTasks(project.id).find((t) => t.id === named.id)).toMatchObject({
      status: "todo",
      progress: 0,
      actual_finish: null,
    });
    expect(listTasks(project.id).find((t) => t.id === wbs.id)).toMatchObject({
      status: "todo",
      progress: 0,
    });
    expect(listTasks(project.id).find((t) => t.id === other.id)?.status).toBe(
      "todo"
    );
  });
});
