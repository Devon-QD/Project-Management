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

import { computeCpm } from "@/lib/schedule/cpm";
import { scheduleCpmInput } from "@/lib/schedule/cpm-inputs";
import { isOutOfPlan, scheduleLeaves } from "@/lib/schedule/progress";
import { projectScheduleCost } from "@/modules/budget/schedule-cost";
import { createProjectFromWizard } from "@/modules/projects/store";
import { applyGridEditsAction, type GridOp } from "@/modules/schedule/grid-actions";
import { exportScheduleXmlAction } from "@/modules/schedule/import/actions";
import { applyCanonical } from "@/modules/schedule/import/apply";
import { parseMspProject } from "@/modules/schedule/import/msp-xml";
import { collectScheduleSnapshot } from "@/modules/schedule/pmtu/snapshot";
import type { SessionPayload } from "@/lib/auth/session";
import { rescheduleProject } from "@/modules/schedule/auto-reschedule";
import { updateTaskAction } from "@/modules/tasks/actions";
import { getTask, listTasks, updateTask } from "@/modules/tasks/store";
import { taskDailyLoad } from "@/modules/tasks/workload";

function project(name: string) {
  return createProjectFromWizard({ org_id: "org-1", name, creator: { id: "user-1", name: "Pat Manager" } }).project;
}

async function edit(projectId: string, ops: GridOp[]) {
  const res = await applyGridEditsAction({ projectId, ops });
  if (!res.ok) throw new Error(res.message);
}

const idOf = (projectId: string, title: string) => listTasks(projectId).find((t) => t.title === title)!.id;
const startOf = (id: string) => getTask(id)!.start_date?.slice(0, 10);

const SESSION = {
  sub: "user-1",
  email: "pm@example.com",
  full_name: "Pat Manager",
  org_id: "org-1",
  role_name: "Project Manager",
  status: "active",
} as unknown as SessionPayload;

/**
 * Survey 5d → Rework 3d → Pour 2d, and Survey → Pour too: automatic, from
 * Mon 1 Mar 2027. Rework costs 900.
 */
async function chain(name: string) {
  const p = project(name);
  await edit(p.id, [
    { op: "create", key: "a", title: "Survey", parentId: null, beforeId: null, duration: "5", start: "2027-03-01" },
    { op: "create", key: "b", title: "Rework", parentId: null, beforeId: null, duration: "3", start: "2027-03-01" },
    { op: "create", key: "c", title: "Pour", parentId: null, beforeId: null, duration: "2", start: "2027-03-01" },
  ]);
  const [a, b, c] = ["Survey", "Rework", "Pour"].map((t) => idOf(p.id, t));
  await edit(p.id, [
    { op: "add-link", taskId: b!, predId: a! },
    { op: "add-link", taskId: c!, predId: b! },
    { op: "add-link", taskId: c!, predId: a! },
  ]);
  for (const t of listTasks(p.id)) updateTask(t.id, { schedule_mode: "auto" });
  updateTask(b!, { cost_amount: 900 });
  await rescheduleProject(p.id, "test", { session: SESSION });
  return p;
}

async function setActive(id: string, active: boolean) {
  const res = await updateTaskAction({ taskId: id, version: getTask(id)!.version, inactive: !active });
  if (!res.ok) throw new Error(res.message);
}

describe("inactive tasks (1.45)", () => {
  it("leave the critical path, automatic scheduling, cost and % complete, and come back", async () => {
    const p = await chain("Inactive chain");
    const [a, b, c] = ["Survey", "Rework", "Pour"].map((t) => idOf(p.id, t));
    expect([startOf(a!), startOf(b!), startOf(c!)]).toEqual(["2027-03-01", "2027-03-08", "2027-03-11"]);
    expect(projectScheduleCost(p.id).byTask[b!]).toBe(900);

    await setActive(b!, false);
    expect(getTask(b!)).toMatchObject({ inactive: true, status: "todo" });
    // Pour no longer waits for Rework, only for Survey.
    expect(startOf(c!)).toBe("2027-03-08");
    // Rework keeps its dates.
    expect(startOf(b!)).toBe("2027-03-08");
    const tasks = listTasks(p.id);
    const cpm = scheduleCpmInput(tasks, { calendarFor: () => null });
    expect(cpm.tasks.map((t) => t.id).sort()).toEqual([a, c].sort());
    expect(computeCpm(cpm.tasks, cpm).find((r) => r.id === b)).toBeUndefined();
    expect(projectScheduleCost(p.id).byTask[b!]).toBeUndefined();
    expect(scheduleLeaves(tasks).map((t) => t.id)).not.toContain(b);
    expect(isOutOfPlan(getTask(b!)!)).toBe(true);

    await setActive(b!, true);
    expect(getTask(b!)!.inactive).toBe(false);
    expect(startOf(c!)).toBe("2027-03-11");
    expect(projectScheduleCost(p.id).byTask[b!]).toBe(900);
  });

  it("carry no resource load", () => {
    const base = { id: "t", title: "T", assignee_id: "u", start_date: "2027-03-01", end_date: "2027-03-02", status: "todo" };
    expect(taskDailyLoad(base, 8).length).toBe(2);
    expect(taskDailyLoad({ ...base, inactive: true }, 8)).toEqual([]);
  });

  it("go out to Project XML as Active 0, come back inactive, and stay in a backup", async () => {
    const p = await chain("Inactive XML");
    const b = idOf(p.id, "Rework");
    await setActive(b, false);
    const out = await exportScheduleXmlAction(p.id);
    if (!out.ok) throw new Error(out.error);
    expect(out.projectCheck.errors).toBe(0);
    const block = (name: string) => new RegExp(`<Task>(?:(?!</Task>)[\\s\\S])*?<Name>${name}</Name>[\\s\\S]*?</Task>`).exec(out.xml)![0];
    expect(block("Rework")).toMatch(/<Name>Rework<\/Name>\s*<Active>0<\/Active>\s*<Manual>/);
    expect(block("Survey")).toContain("<Active>1</Active>");

    const parsed = parseMspProject(out.xml);
    expect(JSON.stringify(parsed.unsupported)).not.toMatch(/Inactive|"Active"/);
    expect(parsed.tasks.find((t) => t.name === "Rework")!.inactive).toBe(true);
    expect(parsed.tasks.find((t) => t.name === "Survey")!.inactive).toBe(false);

    const q = project("Inactive XML back");
    applyCanonical({ org_id: "org-1", project_id: q.id, filename: "plan.xml", actor: { id: "user-1", name: "Pat" }, parsed });
    expect(getTask(idOf(q.id, "Rework"))!.inactive).toBe(true);
    expect(getTask(idOf(q.id, "Survey"))!.inactive).toBeFalsy();

    const snap = collectScheduleSnapshot(p);
    expect(snap.tasks.find((t) => t.title === "Rework")!.inactive).toBe(true);
  });
});
