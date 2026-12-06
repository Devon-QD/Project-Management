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
import { clearLevellingAction, levelProjectAction } from "@/modules/schedule/actions";
import { applyGridEditsAction, type GridOp } from "@/modules/schedule/grid-actions";
import {
  createScheduleResourceAction,
  exportScheduleXmlAction,
  setTaskAssignmentsAction,
} from "@/modules/schedule/import/actions";
import { applyCanonical } from "@/modules/schedule/import/apply";
import { parseMspProject } from "@/modules/schedule/import/msp-xml";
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
const span = (id: string) => {
  const t = getTask(id)!;
  return [t.start_date?.slice(0, 10), t.end_date?.slice(0, 10)];
};

/** Two pours in the same week (Mon 1 – Fri 5 Mar 2027) on one crane crew. */
async function clash(name: string) {
  const p = project(name);
  await edit(p.id, [
    { op: "create", key: "a", title: "Pour A", parentId: null, beforeId: null, duration: "5", start: "2027-03-01" },
    { op: "create", key: "b", title: "Pour B", parentId: null, beforeId: null, duration: "5", start: "2027-03-01" },
  ]);
  const crew = await createScheduleResourceAction({ projectId: p.id, name: "Crane crew", type: "work", max_units: 1 });
  if (!crew.ok) throw new Error(crew.error);
  for (const title of ["Pour A", "Pour B"]) {
    const set = await setTaskAssignmentsAction({
      taskId: idOf(p.id, title),
      rows: [{ resource_id: crew.resource.id, units: 1 }],
    });
    if (!set.ok) throw new Error(set.error);
  }
  // Pour B gives way (equal tasks otherwise tie on their random ids).
  updateTask(idOf(p.id, "Pour B"), { level_priority: 300 });
  return p;
}

async function applyPreview(res: Awaited<ReturnType<typeof levelProjectAction>>, reason: string) {
  if (!res.ok || !res.scenarioId) throw new Error("no preview");
  const reasons = Object.fromEntries(res.result.moves.map((m) => [m.taskId, m.reason]));
  const done = await promoteWhatIfAction({ scenarioId: res.scenarioId, reason, reasons });
  if (!done.ok) throw new Error(done.error);
  return done;
}

describe("levelling priority and Clear levelling (1.41)", () => {
  it("delays the lower priority, and a task at 1000 never moves", async () => {
    const p = await clash("Priorities");
    const a = idOf(p.id, "Pour A");
    const b = idOf(p.id, "Pour B");
    updateTask(a, { level_priority: 200 });
    updateTask(b, { level_priority: 800 });
    const first = await levelProjectAction({ projectId: p.id, mode: "allow_finish" });
    expect(first.ok && first.result.moves.map((m) => m.taskId)).toEqual([a]);

    updateTask(a, { level_priority: 1000 });
    const second = await levelProjectAction({ projectId: p.id, mode: "allow_finish" });
    expect(second.ok && second.result.moves.map((m) => m.taskId)).toEqual([b]);
    expect(second.ok && second.result.protected.map((x) => x.why)).toEqual(["Priority 1000 (do not level)"]);
  });

  it("puts a manual task levelling moved back where it was, once", async () => {
    const p = await clash("Clear manual");
    const b = idOf(p.id, "Pour B");
    const levelled = await levelProjectAction({ projectId: p.id, mode: "allow_finish" });
    expect(levelled.ok && levelled.result.moves.map((m) => m.taskId)).toEqual([b]);
    await applyPreview(levelled, "Resource levelling");
    expect(span(b)).toEqual(["2027-03-08", "2027-03-12"]);

    const clear = await clearLevellingAction({ projectId: p.id });
    if (!clear.ok) throw new Error(clear.error);
    expect(clear.result.moves).toHaveLength(1);
    expect(clear.result.moves[0]).toMatchObject({
      taskId: b,
      to: { start: "2027-03-01", finish: "2027-03-05" },
      reason: "Back to its dates before levelling (1 Mar 2027 – 5 Mar 2027)",
    });
    await applyPreview(clear, "Clear levelling");
    expect(span(b)).toEqual(["2027-03-01", "2027-03-05"]);
    expect(listDateChanges(b)[0]!.reason).toMatch(/^Clear levelling: Back to its dates before levelling/);

    // Nothing left to clear.
    const again = await clearLevellingAction({ projectId: p.id });
    expect(again.ok && again.result.moves).toEqual([]);
    expect(again.ok && again.scenarioId).toBeNull();
  });

  it("leaves a task moved by hand since levelling", async () => {
    const p = await clash("Clear after hand move");
    const b = idOf(p.id, "Pour B");
    await applyPreview(await levelProjectAction({ projectId: p.id, mode: "allow_finish" }), "Resource levelling");
    await edit(p.id, [{ op: "start", taskId: b, text: "2027-03-15" }]);
    const clear = await clearLevellingAction({ projectId: p.id });
    expect(clear.ok && clear.result.moves).toEqual([]);
    expect(clear.ok && clear.result.protected).toEqual([{ taskId: b, title: "Pour B", why: "Moved again since levelling" }]);
  });

  it("clears an automatic task's levelling delay", async () => {
    const p = await clash("Clear auto");
    const a = idOf(p.id, "Pour A");
    const b = idOf(p.id, "Pour B");
    for (const t of listTasks(p.id)) updateTask(t.id, { schedule_mode: "auto" });
    // B follows A's start (SS), so levelling holds it with a delay.
    await edit(p.id, [{ op: "add-link", taskId: b, predId: a, type: "SS" }]);
    await applyPreview(await levelProjectAction({ projectId: p.id, mode: "allow_finish" }), "Resource levelling");
    expect(getTask(b)!.leveling_delay).toBe(5);
    expect(span(b)).toEqual(["2027-03-08", "2027-03-12"]);

    const clear = await clearLevellingAction({ projectId: p.id });
    if (!clear.ok) throw new Error(clear.error);
    expect(clear.cleared).toBe(1);
    expect(clear.result.moves.map((m) => [m.taskId, m.to.start])).toEqual([[b, "2027-03-01"]]);
    await applyPreview(clear, "Clear levelling");
    expect(getTask(b)!.leveling_delay ?? null).toBeNull();
    expect(span(b)).toEqual(["2027-03-01", "2027-03-05"]);
  });

  it("puts back an automatic task with no links (its own start is its anchor)", async () => {
    const p = await clash("Clear auto anchor");
    const b = idOf(p.id, "Pour B");
    for (const t of listTasks(p.id)) updateTask(t.id, { schedule_mode: "auto" });
    await applyPreview(await levelProjectAction({ projectId: p.id, mode: "allow_finish" }), "Resource levelling");
    expect(span(b)).toEqual(["2027-03-08", "2027-03-12"]);
    const clear = await clearLevellingAction({ projectId: p.id });
    if (!clear.ok) throw new Error(clear.error);
    expect(clear.result.moves.map((m) => [m.taskId, m.to.start])).toEqual([[b, "2027-03-01"]]);
    await applyPreview(clear, "Clear levelling");
    expect(span(b)).toEqual(["2027-03-01", "2027-03-05"]);
  });

  it("writes and reads Project's Priority, 0–1000", async () => {
    const p = await clash("Priority XML");
    updateTask(idOf(p.id, "Pour A"), { level_priority: 1000 });
    const out = await exportScheduleXmlAction(p.id);
    if (!out.ok) throw new Error(out.error);
    expect(out.projectCheck.errors).toBe(0);
    const pri = (name: string) =>
      new RegExp(`<Name>${name}</Name>[\\s\\S]*?<Priority>(\\d+)</Priority>`).exec(out.xml)?.[1];
    expect(pri("Pour A")).toBe("1000");
    expect(pri("Pour B")).toBe("300");
    const parsed = parseMspProject(out.xml);
    const byName = new Map(parsed.tasks.map((t) => [t.name, t]));
    expect(byName.get("Pour A")).toMatchObject({ priority: "critical", levelPriority: 1000 });
    expect(byName.get("Pour B")).toMatchObject({ priority: "medium", levelPriority: 300 });

    const q = project("Priority XML import");
    applyCanonical({ org_id: "org-1", project_id: q.id, filename: "plan.xml", actor: { id: "user-1", name: "Pat" }, parsed });
    expect(getTask(idOf(q.id, "Pour A"))!.level_priority).toBe(1000);
    expect(getTask(idOf(q.id, "Pour B"))!.level_priority).toBe(300);
  });
});
