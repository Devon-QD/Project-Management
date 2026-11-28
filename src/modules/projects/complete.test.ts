import { describe, expect, it } from "vitest";

import { addCostEntry } from "@/modules/budget/cost-entries";
import { createCostCode, upsertBudgetLine } from "@/modules/budget/store";
import {
  listCompletionEvents,
  listDnps,
  listProjectDeadlines,
  upsertContract,
  upsertDeadline,
} from "@/modules/contracts/store";
import { createDocument, listDocuments } from "@/modules/documents/store";
import { addPhoto, listPhotos } from "@/modules/field/photos";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { createPO, listPOs } from "@/modules/procurement/store";
import {
  completeProject,
  isActivePortfolioProject,
  isOpenPurchaseOrder,
  listIncompleteProjectTasks,
} from "@/modules/projects/complete";
import { createProjectFromWizard, getProject, listProjects } from "@/modules/projects/store";
import {
  changeTaskDates,
  createTask,
  deleteTask,
  listTasks,
  updateTask,
} from "@/modules/tasks/store";

function uniqueCode() {
  return `CPL-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

describe("mark project complete", () => {
  it("refuses while live tasks are incomplete and does not auto-complete them", () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "Gate probe",
      code: uniqueCode(),
      start_date: "2026-01-06",
      end_date: "2026-12-31",
      creator: { id: "u1", name: "Tester" },
    });
    const open = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Open work",
      start_date: "2026-02-01",
      end_date: "2026-02-20",
    });
    const half = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Half done",
      start_date: "2026-02-01",
      end_date: "2026-02-20",
    });
    updateTask(half.id, { status: "in_progress", progress: 40 });
    const gone = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Deleted leftover",
      start_date: "2026-02-01",
      end_date: "2026-02-20",
    });
    deleteTask(gone.id);
    const cancelled = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Cancelled work",
      start_date: "2026-02-01",
      end_date: "2026-02-20",
    });
    updateTask(cancelled.id, { status: "cancelled", progress: 0 });
    const na = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "N/A work",
      start_date: "2026-02-01",
      end_date: "2026-02-20",
    });
    updateTask(na.id, { status: "na", progress: 0 });
    const fullPct = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Full percent",
      start_date: "2026-02-01",
      end_date: "2026-02-20",
    });
    updateTask(fullPct.id, { status: "todo", progress: 100 });

    upsertContract({
      id: crypto.randomUUID(),
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      edition_id: "fidic-red-2017",
      our_side: "contractor",
      reference: "GATE-FIDIC",
      title: "Gate contract",
      is_primary: true,
      status: "active",
      locked_at: null,
      locked_by: null,
    });

    const listed = listIncompleteProjectTasks(project.id);
    expect(listed.map((t) => t.title).sort()).toEqual(["Half done", "Open work"]);

    const refused = completeProject(project.id);
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error).toMatch(/2 live tasks are not complete/i);
    expect(refused.incomplete?.map((t) => t.title).sort()).toEqual([
      "Half done",
      "Open work",
    ]);
    expect(getProject(project.id)?.status).not.toBe("completed");
    expect(listCompletionEvents(project.id)).toEqual([]);
    expect(listDnps(project.id)).toEqual([]);
    expect(listTasks(project.id).find((t) => t.id === open.id)?.status).toBe("todo");
    expect(listTasks(project.id).find((t) => t.id === open.id)?.progress).toBe(0);
    expect(listTasks(project.id).find((t) => t.id === half.id)?.progress).toBe(40);

    updateTask(open.id, { status: "done", progress: 100 });
    updateTask(half.id, { status: "done", progress: 100 });
    const passed = completeProject(project.id);
    expect(passed.ok).toBe(true);
    expect(getProject(project.id)?.status).toBe("completed");
  });

  it("sets completed, snapshots, drops from active, keeps openable, locks time-bar, keeps POs/docs/photos", () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "Completion probe",
      code: uniqueCode(),
      start_date: "2026-01-06",
      end_date: "2026-12-31",
      creator: { id: "u1", name: "Tester" },
    });

    const openTask = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Open work",
      start_date: "2026-02-01",
      end_date: "2026-02-20",
    });
    const bar = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Cl. 20.2 notice",
      start_date: "2026-03-01",
      end_date: "2026-03-28",
    });
    updateTask(bar.id, { is_time_bar: true, date_locked: false });

    const doc = createDocument({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Handover drawings",
      doc_type: "drawing",
      file_name: "handover.pdf",
      uploaded_by: "Tester",
    });
    const photo = addPhoto({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      caption: "Final inspection",
      taken_at: "2026-11-01T12:00:00Z",
      taken_by: "Tester",
      url: "/placeholder-photo.svg",
      lat: null,
      lng: null,
      file_id: null,
    });

    const code = createCostCode({
      org_id: DEMO_ORG_ID,
      code: `CC-${uniqueCode().slice(-6)}`,
      name: "Close-out",
    });
    upsertBudgetLine({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      cost_code_id: code.id,
      original_amount_base: 50_000,
    });
    addCostEntry({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      cost_code_id: code.id,
      amount_base: 12_000,
      description: "Posted actual",
      entry_date: "2026-06-01",
      po_id: null,
    });
    const po = createPO({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      supplier_id: "supplier-closeout",
      currency: "TTD",
      fx_rate: 1,
      lines: [
        {
          description: "Remaining materials",
          qty: 1,
          unit_price: 8000,
          cost_code_id: code.id,
        },
      ],
      task_ids: [],
    });

    upsertContract({
      id: crypto.randomUUID(),
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      edition_id: "fidic-red-2017",
      our_side: "contractor",
      reference: "CPL-FIDIC",
      title: "Test contract",
      is_primary: true,
      status: "active",
      locked_at: null,
      locked_by: null,
    });
    const deadlineId = crypto.randomUUID();
    upsertDeadline({
      id: deadlineId,
      org_id: DEMO_ORG_ID,
      contract_id: "c1",
      project_id: project.id,
      source_type: "claim",
      source_id: "claim-1",
      rule_key: "claim_notice",
      anchor_date: "2026-03-01",
      due_date: "2026-03-28",
      is_ours: true,
      consequence: "time_bar",
      status: "open",
      extra: { alerted: [] },
    });

    expect(isActivePortfolioProject(project)).toBe(true);
    expect(listProjects().some((p) => p.id === project.id)).toBe(true);

    updateTask(openTask.id, { status: "done", progress: 100 });
    updateTask(bar.id, { status: "done", progress: 100 });

    const result = completeProject(project.id);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.fidic?.toc?.status).toBe("issued");
    expect(result.fidic?.dnp?.status).toBe("running");
    expect(listCompletionEvents(project.id).some((e) => e.status === "issued")).toBe(
      true
    );
    expect(listDnps(project.id).length).toBe(1);

    const live = getProject(project.id);
    expect(live?.status).toBe("completed");
    expect(live?.completed_at).toBeTruthy();
    expect(live?.completion_snapshot).toBeTruthy();
    expect(live?.completion_snapshot?.schedule.taskCount).toBeGreaterThan(0);
    expect(live?.completion_snapshot?.budget.original).toBe(50_000);
    expect(live?.completion_snapshot?.cost.actual).toBe(12_000);
    expect(isActivePortfolioProject(live!)).toBe(false);
    expect(listProjects().some((p) => p.id === project.id)).toBe(true);

    expect(listDocuments(project.id).some((d) => d.id === doc.id)).toBe(true);
    expect(listPhotos(project.id).some((p) => p.id === photo.id)).toBe(true);

    const poAfter = listPOs({ project_id: project.id }).find((p) => p.id === po.id);
    expect(poAfter?.status).toBe(po.status);
    expect(isOpenPurchaseOrder(poAfter!)).toBe(true);
    expect(result.openPos.some((p) => p.id === po.id)).toBe(true);

    const barAfter = listTasks(project.id).find((t) => t.id === bar.id);
    expect(barAfter?.date_locked).toBe(true);
    expect(barAfter?.end_date).toBe("2026-03-28");
    const locked = changeTaskDates({
      taskId: bar.id,
      start_date: "2026-04-01",
      end_date: "2026-04-20",
      reason: "should not move",
      source: "table",
      actor: { id: "u1", name: "Tester" },
    });
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.error).toBe("date_locked");

    const openAfter = listTasks(project.id).find((t) => t.id === openTask.id);
    expect(openAfter?.date_locked).toBeFalsy();
    const dl = listProjectDeadlines(project.id).find((d) => d.id === deadlineId);
    expect(dl?.due_date).toBe("2026-03-28");
    expect(dl?.dates_locked).toBe(true);
    expect(dl?.extra?.dates_locked).toBe(true);

    const again = completeProject(project.id);
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.already).toBe(true);
    expect(listDocuments(project.id).some((d) => d.id === doc.id)).toBe(true);
    expect(listPhotos(project.id).some((p) => p.id === photo.id)).toBe(true);
    expect(listPOs({ project_id: project.id }).find((p) => p.id === po.id)?.status).toBe(
      po.status
    );
  });
});
