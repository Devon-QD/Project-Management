import { beforeEach, describe, expect, it, vi } from "vitest";

const { denied, revalidated } = vi.hoisted(() => ({
  denied: { value: false },
  revalidated: [] as string[],
}));

vi.mock("@/modules/auth/actions", () => ({
  requireSession: async () => ({
    sub: "user-1",
    email: "procurement@example.com",
    full_name: "Pat Procurement",
    org_id: "org-1",
    role_id: "00000000-0000-4000-8000-000000000013",
    role_name: "Procurement Officer",
    role_ids: ["00000000-0000-4000-8000-000000000013"],
    role_names: ["Procurement Officer"],
    status: "active",
  }),
}));
vi.mock("@/lib/permissions/check", async () => {
  class PermissionDeniedError extends Error {
    readonly code = "PERMISSION_DENIED" as const;
    constructor(public readonly permission: string) {
      super(`Permission denied: ${permission}`);
      this.name = "PermissionDeniedError";
    }
  }
  return {
    PermissionDeniedError,
    requirePermission: async (_s: unknown, key: string) => {
      if (denied.value) throw new PermissionDeniedError(key);
    },
  };
});
vi.mock("next/cache", () => ({
  revalidatePath: (p: string) => {
    revalidated.push(p);
  },
}));
vi.mock("@/lib/audit/log", () => ({
  logAudit: async () => undefined,
}));
vi.mock("@/lib/events/emit", () => ({
  emitEvent: async () => ({ id: "evt-1" }),
}));

import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { weightedPctExact } from "@/lib/schedule/progress";
import {
  archiveProcurementHubAction,
  completePackagePhaseAction,
  createProjectPackageAction,
  deleteProjectPackageAction,
  listProjectPackagesAction,
  setProcurementOnScheduleAction,
  unarchiveProcurementHubAction,
  uncompletePackagePhaseAction,
  updatePackagePhaseAction,
  updatePackageStepAction,
} from "@/modules/procurement/packages/actions";
import { buildProcurementHubCards } from "@/modules/procurement/packages/hub";
import {
  createPackage,
  ensurePackageDemoSeed,
  getPackage,
  listPackages,
  setActionableStepsStatus,
} from "@/modules/procurement/packages/store";
import {
  createProjectFromWizard,
  getProject,
  listProjects,
  procurementOnSchedule,
} from "@/modules/projects/store";
import { createTask, listTasks } from "@/modules/tasks/store";

function form(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

describe("updatePackageStepAction", () => {
  beforeEach(() => {
    denied.value = false;
    revalidated.length = 0;
    ensureDemoSeed();
    ensurePackageDemoSeed();
  });

  it("saves the status, revalidates every page that shows it, and the next read sees it", async () => {
    const pkg = listPackages(DEMO_PROJECT_ID)[0]!;
    const before = (await listProjectPackagesAction(DEMO_PROJECT_ID))[0]!;
    const phaseC = before.phases.find((p) => p.id === "C")!;

    const res = await updatePackageStepAction(
      DEMO_PROJECT_ID,
      form({ package_id: pkg.id, step_key: "c_issue", status: "done" })
    );
    expect(res).toMatchObject({ ok: true, status: "done" });
    expect(revalidated).toEqual(
      expect.arrayContaining([
        `/projects/${DEMO_PROJECT_ID}/procurement`,
        `/projects/${DEMO_PROJECT_ID}/schedule`,
        `/projects/${DEMO_PROJECT_ID}/reports`,
        "/procurement",
      ])
    );

    const after = (await listProjectPackagesAction(DEMO_PROJECT_ID))[0]!;
    expect(after.phases.find((p) => p.id === "C")!.pct).toBeGreaterThan(phaseC.pct);

    await updatePackageStepAction(
      DEMO_PROJECT_ID,
      form({ package_id: pkg.id, step_key: "c_issue", status: "not_started" })
    );
  });

  it("refuses a stale package save instead of last-write-wins", async () => {
    const pkg = listPackages(DEMO_PROJECT_ID)[0]!;
    const first = await updatePackageStepAction(
      DEMO_PROJECT_ID,
      form({
        package_id: pkg.id,
        step_key: "c_issue",
        status: "done",
        expected_updated_at: pkg.updated_at,
      })
    );
    expect(first.ok).toBe(true);
    const after = getPackage(pkg.id)!;
    const stale = await updatePackageStepAction(
      DEMO_PROJECT_ID,
      form({
        package_id: pkg.id,
        step_key: "c_issue",
        status: "not_started",
        expected_updated_at: "1999-01-01T00:00:00.000Z",
      })
    );
    expect(stale).toMatchObject({ ok: false, error: "conflict" });
    expect(getPackage(pkg.id)?.updated_at).toBe(after.updated_at);
    expect(getPackage(pkg.id)?.steps.find((s) => s.key === "c_issue")?.status).toBe(
      "done"
    );
  });

  it("refuses a stale Mark phase complete instead of last-write-wins", async () => {
    const pkg = listPackages(DEMO_PROJECT_ID)[0]!;
    const first = await updatePackageStepAction(
      DEMO_PROJECT_ID,
      form({
        package_id: pkg.id,
        step_key: "c_issue",
        status: "done",
        expected_updated_at: pkg.updated_at,
      })
    );
    expect(first.ok).toBe(true);
    const after = getPackage(pkg.id)!;
    const stale = await completePackagePhaseAction(
      DEMO_PROJECT_ID,
      form({
        package_id: pkg.id,
        phase_id: "C",
        expected_updated_at: "1999-01-01T00:00:00.000Z",
      })
    );
    expect(stale).toMatchObject({ ok: false, error: "conflict" });
    expect(getPackage(pkg.id)?.updated_at).toBe(after.updated_at);
  });

  it("saves start and finish dates and the next read sees them", async () => {
    const pkg = listPackages(DEMO_PROJECT_ID)[0]!;
    const before = pkg.steps.find((s) => s.key === "c_tender")!;
    const res = await updatePackageStepAction(
      DEMO_PROJECT_ID,
      form({
        package_id: pkg.id,
        step_key: "c_tender",
        status: before.status,
        planned_start: "2026-04-01",
        planned_end: "2026-04-15",
      })
    );
    expect(res).toMatchObject({ ok: true });
    const after = (await listProjectPackagesAction(DEMO_PROJECT_ID))[0]!;
    const step = after.steps.find((s) => s.key === "c_tender")!;
    expect(step.planned_start?.slice(0, 10)).toBe("2026-04-01");
    expect(step.planned_end?.slice(0, 10)).toBe("2026-04-15");

    const inverted = await updatePackageStepAction(
      DEMO_PROJECT_ID,
      form({
        package_id: pkg.id,
        step_key: "c_tender",
        status: before.status,
        planned_start: "2026-04-20",
        planned_end: "2026-04-01",
      })
    );
    expect(inverted).toMatchObject({
      ok: false,
      error: "Finish must be on or after start.",
    });

    await updatePackageStepAction(
      DEMO_PROJECT_ID,
      form({
        package_id: pkg.id,
        step_key: "c_tender",
        status: before.status,
        planned_start: before.planned_start ?? "",
        planned_end: before.planned_end ?? "",
      })
    );
  });

  it("saves every step in a phase together", async () => {
    const pkg = listPackages(DEMO_PROJECT_ID)[0]!;
    const res = await updatePackagePhaseAction(
      DEMO_PROJECT_ID,
      form({
        package_id: pkg.id,
        phase_id: "B",
        "status:b_draft": "done",
        "status:b_legal_tech": "in_progress",
        "status:b_ao_issue": "not_started",
        "status:b_committee": "na",
      })
    );
    expect(res).toMatchObject({
      ok: true,
      phaseId: "B",
      statuses: {
        b_draft: "done",
        b_legal_tech: "in_progress",
        b_ao_issue: "not_started",
        b_committee: "na",
      },
    });
    expect(res.ok && "schedule" in res ? res.schedule : []).toEqual(
      expect.any(Array)
    );
    const after = (await listProjectPackagesAction(DEMO_PROJECT_ID))[0]!;
    const byKey = Object.fromEntries(after.steps.map((s) => [s.key, s.status]));
    expect(byKey.b_draft).toBe("done");
    expect(byKey.b_legal_tech).toBe("in_progress");
    expect(byKey.b_committee).toBe("na");

    await updatePackagePhaseAction(
      DEMO_PROJECT_ID,
      form({
        package_id: pkg.id,
        phase_id: "B",
        "status:b_draft": "not_started",
        "status:b_legal_tech": "not_started",
        "status:b_ao_issue": "not_started",
        "status:b_committee": "not_started",
      })
    );
  });

  it("marks every step in a phase Done and leaves other phases alone", async () => {
    const pkg = listPackages(DEMO_PROJECT_ID)[0]!;
    const res = await completePackagePhaseAction(
      DEMO_PROJECT_ID,
      form({ package_id: pkg.id, phase_id: "C" })
    );
    expect(res).toMatchObject({
      ok: true,
      phaseId: "C",
      statuses: {
        c_issue: "done",
        c_tender: "done",
        c_addenda: "done",
      },
    });
    const after = (await listProjectPackagesAction(DEMO_PROJECT_ID))[0]!;
    const byKey = Object.fromEntries(after.steps.map((s) => [s.key, s.status]));
    expect(byKey.c_issue).toBe("done");
    expect(byKey.c_tender).toBe("done");
    expect(byKey.d_opening).toBe("not_started");
    expect(revalidated).toEqual(
      expect.arrayContaining([
        `/projects/${DEMO_PROJECT_ID}/procurement`,
        `/projects/${DEMO_PROJECT_ID}/schedule`,
      ])
    );

    await updatePackagePhaseAction(
      DEMO_PROJECT_ID,
      form({
        package_id: pkg.id,
        phase_id: "C",
        "status:c_issue": "not_started",
        "status:c_tender": "not_started",
        "status:c_addenda": "not_started",
      })
    );
  });

  it("marks matching schedule tasks 100% Done on item save and phase complete", async () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "Procurement schedule link",
      code: `PSL-${Date.now().toString(36)}`,
      creator: { id: "user-1", name: "Pat Manager" },
    });
    const opening = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Opening record",
      start_date: "2026-01-09",
      end_date: "2026-01-12",
      progress: 0,
    });
    const issue = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Issue / advertise",
      wbs_code: "C.1",
      start_date: "2026-02-02",
      end_date: "2026-02-04",
      progress: 0,
    });
    const leftover = createTask({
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
      title: "Linked package",
      task_id: leftover.id,
    });
    const beforePct = weightedPctExact(listTasks(project.id));

    const item = await updatePackageStepAction(
      project.id,
      form({ package_id: pkg.id, step_key: "d_opening", status: "done" })
    );
    expect(item).toMatchObject({ ok: true, status: "done" });
    expect(item.ok && item.schedule?.map((s) => s.id)).toEqual([opening.id]);
    expect(listTasks(project.id).find((t) => t.id === opening.id)).toMatchObject({
      status: "done",
      progress: 100,
    });
    expect(listTasks(project.id).find((t) => t.id === leftover.id)?.progress).toBe(
      0
    );

    const phase = await completePackagePhaseAction(
      project.id,
      form({ package_id: pkg.id, phase_id: "C" })
    );
    expect(phase.ok && phase.schedule?.map((s) => s.id)).toEqual(
      expect.arrayContaining([issue.id])
    );
    expect(listTasks(project.id).find((t) => t.id === issue.id)).toMatchObject({
      status: "done",
      progress: 100,
    });
    expect(listTasks(project.id).find((t) => t.id === leftover.id)?.progress).toBe(
      0
    );
    expect(weightedPctExact(listTasks(project.id))).toBeGreaterThan(beforePct);
  });

  it("undoes Mark phase complete and reopens matching schedule tasks", async () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "Procurement unmark phase",
      code: `PUP-${Date.now().toString(36)}`,
      creator: { id: "user-1", name: "Pat Manager" },
    });
    const issue = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Issue / advertise",
      wbs_code: "C.1",
      start_date: "2026-02-02",
      end_date: "2026-02-04",
      progress: 0,
    });
    const pkg = createPackage({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Unmark package",
    });

    const marked = await completePackagePhaseAction(
      project.id,
      form({ package_id: pkg.id, phase_id: "C" })
    );
    expect(marked.ok).toBe(true);
    expect(listTasks(project.id).find((t) => t.id === issue.id)).toMatchObject({
      status: "done",
      progress: 100,
    });

    const undid = await uncompletePackagePhaseAction(
      project.id,
      form({
        package_id: pkg.id,
        phase_id: "C",
        expected_updated_at: getPackage(pkg.id)!.updated_at,
      })
    );
    expect(undid).toMatchObject({ ok: true, phaseId: "C" });
    expect(undid.ok && undid.statuses).toMatchObject({
      c_issue: "not_started",
      c_tender: "not_started",
      c_addenda: "not_started",
    });
    const listed = await listProjectPackagesAction(project.id);
    const phaseC = listed
      .find((p) => p.id === pkg.id)
      ?.phases.find((p) => p.id === "C");
    expect(phaseC?.status).toBe("not_started");
    expect(listTasks(project.id).find((t) => t.id === issue.id)).toMatchObject({
      status: "todo",
      progress: 0,
      actual_finish: null,
    });

    const empty = await uncompletePackagePhaseAction(
      project.id,
      form({
        package_id: pkg.id,
        phase_id: "C",
        expected_updated_at: getPackage(pkg.id)!.updated_at,
      })
    );
    expect(empty).toMatchObject({
      ok: false,
      error: "Phase has no completed steps to undo.",
    });
  });

  it("refuses Undo phase complete without procurement phase permission", async () => {
    denied.value = true;
    const pkg = listPackages(DEMO_PROJECT_ID)[0]!;
    const res = await uncompletePackagePhaseAction(
      DEMO_PROJECT_ID,
      form({ package_id: pkg.id, phase_id: "A" })
    );
    expect(res).toMatchObject({
      ok: false,
      error:
        "Only Procurement Officers (or Admin) can unmark procurement phases.",
    });
  });

  it("sets matching schedule tasks to N/A on item save and skips N/A on phase complete", async () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "Procurement N/A schedule",
      code: `PNA-${Date.now().toString(36)}`,
      creator: { id: "user-1", name: "Pat Manager" },
    });
    const addenda = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Clarifications / addenda",
      start_date: "2026-01-09",
      end_date: "2026-01-12",
      progress: 0,
    });
    const issue = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Issue / advertise",
      start_date: "2026-01-09",
      end_date: "2026-01-12",
      progress: 0,
    });
    const leftover = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Finishes",
      start_date: "2026-01-09",
      end_date: "2026-01-12",
      progress: 0,
    });
    const pkg = createPackage({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "N/A package",
    });

    const item = await updatePackageStepAction(
      project.id,
      form({ package_id: pkg.id, step_key: "c_addenda", status: "na" })
    );
    expect(item).toMatchObject({ ok: true, status: "na" });
    expect(item.ok && item.schedule?.map((s) => s.id)).toEqual([addenda.id]);
    expect(listTasks(project.id).find((t) => t.id === addenda.id)?.status).toBe(
      "na"
    );
    expect(listTasks(project.id).find((t) => t.id === leftover.id)?.status).toBe(
      "todo"
    );

    const phase = await completePackagePhaseAction(
      project.id,
      form({ package_id: pkg.id, phase_id: "C" })
    );
    expect(phase).toMatchObject({
      ok: true,
      statuses: {
        c_issue: "done",
        c_tender: "done",
        c_addenda: "na",
      },
    });
    expect(listTasks(project.id).find((t) => t.id === addenda.id)?.status).toBe(
      "na"
    );
    expect(listTasks(project.id).find((t) => t.id === issue.id)).toMatchObject({
      status: "done",
      progress: 100,
    });
    expect(listTasks(project.id).find((t) => t.id === leftover.id)?.status).toBe(
      "todo"
    );
    // 4d done + 4d N/A excluded + 4d todo = 50%
    expect(weightedPctExact(listTasks(project.id))).toBe(50);
  });

  it("returns errors instead of throwing or silently succeeding", async () => {
    const pkg = listPackages(DEMO_PROJECT_ID)[0]!;
    expect(
      await updatePackageStepAction(
        DEMO_PROJECT_ID,
        form({ package_id: pkg.id, step_key: "nope", status: "done" })
      )
    ).toMatchObject({ ok: false, error: "Step not found" });
    expect(
      await updatePackageStepAction(
        DEMO_PROJECT_ID,
        form({ package_id: pkg.id, step_key: "c_issue", status: "bogus" })
      )
    ).toMatchObject({ ok: false, error: "Invalid status" });
    expect(
      await updatePackageStepAction(
        "other-project",
        form({ package_id: pkg.id, step_key: "c_issue", status: "done" })
      )
    ).toMatchObject({ ok: false, error: "Package not found" });

    denied.value = true;
    const res = await updatePackageStepAction(
      DEMO_PROJECT_ID,
      form({ package_id: pkg.id, step_key: "c_issue", status: "done" })
    );
    expect(res).toMatchObject({
      ok: false,
      error:
        "Only Procurement Officers (or Admin) can change procurement phase steps.",
    });
    expect(
      await completePackagePhaseAction(
        DEMO_PROJECT_ID,
        form({ package_id: pkg.id, phase_id: "C" })
      )
    ).toMatchObject({
      ok: false,
      error:
        "Only Procurement Officers (or Admin) can mark procurement phases complete.",
    });
  });
});

describe("setProcurementOnScheduleAction", () => {
  beforeEach(() => {
    denied.value = false;
    ensureDemoSeed();
    ensurePackageDemoSeed();
  });

  it("persists the per-project schedule flag", async () => {
    const before = procurementOnSchedule(getProject(DEMO_PROJECT_ID));
    expect(before).toBe(true);

    const off = await setProcurementOnScheduleAction(DEMO_PROJECT_ID, false);
    expect(off).toEqual({ ok: true, enabled: false });
    expect(procurementOnSchedule(getProject(DEMO_PROJECT_ID))).toBe(false);

    const on = await setProcurementOnScheduleAction(DEMO_PROJECT_ID, true);
    expect(on).toEqual({ ok: true, enabled: true });
    expect(procurementOnSchedule(getProject(DEMO_PROJECT_ID))).toBe(true);
  });
});

describe("archiveProcurementHubAction", () => {
  beforeEach(() => {
    denied.value = false;
    ensureDemoSeed();
    ensurePackageDemoSeed();
  });

  it("hides a finished project from the hub and keeps packages", async () => {
    const { project } = createProjectFromWizard({
      org_id: "org-1",
      name: "Archive Action Probe",
      code: `HUB-${Date.now().toString(36)}`,
      creator: { id: "user-1", name: "Pat Manager" },
    });
    const created = createPackage({
      org_id: "org-1",
      project_id: project.id,
      title: "Complete package",
    });
    setActionableStepsStatus(created.id, "done");

    expect(
      await archiveProcurementHubAction(project.id)
    ).toEqual({ ok: true, projectId: project.id });

    const cards = buildProcurementHubCards({
      projects: listProjects(),
      packages: listPackages(),
    });
    expect(cards.some((c) => c.projectId === project.id)).toBe(false);
    expect(listPackages(project.id)).toHaveLength(1);
    expect(getProject(project.id)?.procurement_hub_archived_at).toBeTruthy();

    expect(await unarchiveProcurementHubAction(project.id)).toEqual({
      ok: true,
      projectId: project.id,
    });
    expect(
      buildProcurementHubCards({
        projects: listProjects(),
        packages: listPackages(),
      }).some((c) => c.projectId === project.id)
    ).toBe(true);
  });

  it("refuses incomplete packages", async () => {
    const { project } = createProjectFromWizard({
      org_id: "org-1",
      name: "Incomplete Archive Probe",
      code: `INC-${Date.now().toString(36)}`,
      creator: { id: "user-1", name: "Pat Manager" },
    });
    createPackage({
      org_id: "org-1",
      project_id: project.id,
      title: "Open package",
    });
    const res = await archiveProcurementHubAction(project.id);
    expect(res).toMatchObject({
      ok: false,
      error: "Finish remaining steps before archiving.",
    });
  });
});

describe("createProjectPackageAction", () => {
  beforeEach(() => {
    denied.value = false;
    revalidated.length = 0;
    ensureDemoSeed();
  });

  it("chains calendar-day step dates from one start date", async () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "Create package start",
      code: `CPS-${Date.now().toString(36)}`,
      creator: { id: "user-1", name: "Pat Manager" },
    });
    const res = await createProjectPackageAction(
      project.id,
      form({
        title: "Start-date package",
        method: "ITT",
        start_date: "2026-03-06",
      })
    );
    expect(res).toMatchObject({ ok: true });
    const pkg = getPackage((res as { id: string }).id)!;
    expect(pkg.steps.find((s) => s.key === "a_prf")).toMatchObject({
      planned_start: "2026-03-06",
      planned_end: "2026-03-08",
    });
    expect(pkg.steps.find((s) => s.key === "a_funds")?.planned_start).toBe(
      "2026-03-09"
    );
  });

  it("accepts custom per-step dates from Advanced create", async () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "Create package advanced",
      code: `CPA-${Date.now().toString(36)}`,
      creator: { id: "user-1", name: "Pat Manager" },
    });
    const res = await createProjectPackageAction(
      project.id,
      form({
        title: "Advanced dates package",
        method: "RFQ",
        start_date: "2026-03-02",
        "step_start:a_prf": "2026-03-10",
        "step_end:a_prf": "2026-03-12",
      })
    );
    expect(res).toMatchObject({ ok: true });
    const pkg = getPackage((res as { id: string }).id)!;
    expect(pkg.steps.find((s) => s.key === "a_prf")).toMatchObject({
      planned_start: "2026-03-10",
      planned_end: "2026-03-12",
    });
    expect(pkg.steps.find((s) => s.key === "a_funds")?.planned_start).toBe(
      "2026-03-05"
    );
  });

  it("rejects inverted custom dates", async () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "Create package inverted",
      code: `CPI-${Date.now().toString(36)}`,
      creator: { id: "user-1", name: "Pat Manager" },
    });
    const res = await createProjectPackageAction(
      project.id,
      form({
        title: "Inverted dates",
        start_date: "2026-03-02",
        "step_start:a_prf": "2026-03-12",
        "step_end:a_prf": "2026-03-10",
      })
    );
    expect(res).toEqual({
      ok: false,
      error: "Finish must be on or after start.",
    });
    expect(listPackages(project.id)).toHaveLength(0);
  });
});

describe("deleteProjectPackageAction", () => {
  beforeEach(() => {
    denied.value = false;
    revalidated.length = 0;
    ensureDemoSeed();
    ensurePackageDemoSeed();
  });

  it("hides the package from the next project list", async () => {
    const { project } = createProjectFromWizard({
      org_id: "org-1",
      name: "Delete package action",
      code: `DELPKG-${Date.now().toString(36)}`,
      creator: { id: "user-1", name: "Pat Manager" },
    });
    const created = createPackage({
      org_id: "org-1",
      project_id: project.id,
      title: "QA leftover",
    });
    expect(listPackages(project.id)).toHaveLength(1);

    const res = await deleteProjectPackageAction(project.id, created.id);
    expect(res).toEqual({ ok: true, id: created.id });
    expect(listPackages(project.id)).toHaveLength(0);
    expect(getPackage(created.id)).toBeNull();
    expect(
      revalidated.some((p) => p.includes(`/projects/${project.id}/procurement`))
    ).toBe(true);
  });

  it("refuses when permission is denied", async () => {
    denied.value = true;
    const pkg = listPackages(DEMO_PROJECT_ID)[0]!;
    const res = await deleteProjectPackageAction(DEMO_PROJECT_ID, pkg.id);
    expect(res).toMatchObject({
      ok: false,
      error: "You don't have permission to delete packages.",
    });
    expect(getPackage(pkg.id)?.id).toBe(pkg.id);
  });
});
