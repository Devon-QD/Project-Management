import { describe, expect, it, vi } from "vitest";

vi.mock("@/modules/auth/actions", () => ({
  requireSession: async () => ({
    sub: "user-1",
    email: "pm@example.com",
    full_name: "Pat Manager",
    org_id: "org-1",
    role_name: "Project Manager",
    status: "active",
  }),
}));
vi.mock("@/lib/permissions/check", () => ({ requirePermission: async () => undefined, hasPermission: () => true }));
vi.mock("@/lib/permissions/project-acl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/permissions/project-acl")>();
  return { ...actual, canWriteProject: () => true, canViewProject: () => true };
});
vi.mock("@/lib/audit/log", () => ({ logAudit: async () => undefined }));
vi.mock("@/lib/events/emit", () => ({ emitEvent: async () => undefined }));
vi.mock("@/modules/notifications/engine", () => ({ notifyTaskUpdated: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/persistence/sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/persistence/sync")>();
  return { ...actual, flushPersistence: async () => undefined, reloadSqlCollections: async () => undefined };
});

import { createProjectFromWizard } from "@/modules/projects/store";
import { levelDefaultsAction, levelProjectAction } from "@/modules/schedule/actions";
import { applyGridEditsAction, type GridOp } from "@/modules/schedule/grid-actions";
import { createScheduleResourceAction, setTaskAssignmentsAction } from "@/modules/schedule/import/actions";
import { promoteWhatIfAction } from "@/modules/schedule/scenario-actions";
import { getTask, listDateChanges, listTasks, updateTask } from "@/modules/tasks/store";

function project(name: string) {
  return createProjectFromWizard({ org_id: "org-1", name, creator: { id: "user-1", name: "Pat Manager" } }).project;
}

async function edit(projectId: string, ops: GridOp[]) {
  const res = await applyGridEditsAction({ projectId, ops });
  if (!res.ok) throw new Error(res.message);
}

const idOf = (projectId: string, title: string) => listTasks(projectId).find((t) => t.title === title)!.id;
const when = (id: string) => {
  const t = getTask(id)!;
  return [t.start_date?.slice(0, 10), t.start_time ?? null, t.end_date?.slice(0, 10), t.end_time ?? null];
};

/** Two morning lifts (Mon 1 Mar 2027, 08:00–12:00) on one crane crew. */
async function lifts(name: string) {
  const p = project(name);
  await edit(p.id, [
    { op: "create", key: "a", title: "Lift A", parentId: null, beforeId: null, duration: "1", start: "2027-03-01" },
    { op: "create", key: "b", title: "Lift B", parentId: null, beforeId: null, duration: "1", start: "2027-03-01" },
  ]);
  for (const title of ["Lift A", "Lift B"]) {
    updateTask(idOf(p.id, title), { start_date: "2027-03-01", end_date: "2027-03-01", end_time: "12:00" });
  }
  const crew = await createScheduleResourceAction({ projectId: p.id, name: "Crane crew", type: "work", max_units: 1 });
  if (!crew.ok) throw new Error(crew.error);
  for (const title of ["Lift A", "Lift B"]) {
    const set = await setTaskAssignmentsAction({ taskId: idOf(p.id, title), rows: [{ resource_id: crew.resource.id, units: 1 }] });
    if (!set.ok) throw new Error(set.error);
  }
  updateTask(idOf(p.id, "Lift B"), { level_priority: 300 });
  return p;
}

async function apply(res: Awaited<ReturnType<typeof levelProjectAction>>) {
  if (!res.ok || !res.scenarioId) throw new Error("no preview");
  const reasons = Object.fromEntries(res.result.moves.map((m) => [m.taskId, m.reason]));
  const done = await promoteWhatIfAction({ scenarioId: res.scenarioId, reason: "Resource levelling", reasons });
  if (!done.ok) throw new Error(done.error);
}

describe("levelling hour by hour, preview and Apply (1.42)", () => {
  it("starts hour by hour on a project with part-day tasks", async () => {
    const p = await lifts("Defaults");
    expect(await levelDefaultsAction({ projectId: p.id })).toEqual({ basis: "hour" });
    const q = project("Whole days");
    expect(await levelDefaultsAction({ projectId: q.id })).toEqual({ basis: "day" });
  });

  it("moves a manual lift to the afternoon and Apply sets its times", async () => {
    const p = await lifts("Manual lifts");
    const b = idOf(p.id, "Lift B");
    const day = await levelProjectAction({ projectId: p.id, mode: "allow_finish" });
    expect(day.ok && day.result.moves).toEqual([]);

    const res = await levelProjectAction({ projectId: p.id, mode: "allow_finish", basis: "hour" });
    if (!res.ok) throw new Error(res.error);
    expect(res.result.moves.map((m) => [m.taskId, m.to.startTime, m.to.finishTime])).toEqual([[b, "13:00", null]]);
    const row = res.overlay.find((o) => o.task_id === b)!;
    expect(row).toMatchObject({ timesSet: true, startTime: "13:00", finishTime: null, wouldMove: true });
    await apply(res);
    expect(when(b)).toEqual(["2027-03-01", "13:00", "2027-03-01", null]);
    expect(listDateChanges(b)[0]!.reason).toMatch(/^Resource levelling: Delayed 4 hours \(to 13:00\): Crane crew busy on 'Lift A'/);

    // Levelled: nothing left to move.
    const again = await levelProjectAction({ projectId: p.id, mode: "allow_finish", basis: "hour" });
    expect(again.ok && again.result.moves).toEqual([]);
  });

  it("holds an automatic lift at 13:00 with part of a day's levelling delay", async () => {
    const p = await lifts("Automatic lifts");
    const b = idOf(p.id, "Lift B");
    for (const t of listTasks(p.id)) updateTask(t.id, { schedule_mode: "auto" });
    await apply(await levelProjectAction({ projectId: p.id, mode: "allow_finish", basis: "hour" }));
    expect(when(b)).toEqual(["2027-03-01", "13:00", "2027-03-01", null]);
    // Half a working day (08:00 → 13:00 is four working hours of eight).
    expect(getTask(b)!.leveling_delay).toBeCloseTo(0.5, 6);
  });
});
