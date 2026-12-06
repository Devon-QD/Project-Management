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
vi.mock("@/lib/permissions/check", () => ({ requirePermission: async () => undefined }));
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
import { rescheduleProject } from "@/modules/schedule/auto-reschedule";
import { findElapsedCalendar } from "@/modules/schedule/elapsed-calendar";
import { applyGridEditsAction, type GridOp } from "@/modules/schedule/grid-actions";
import { exportScheduleXmlAction } from "@/modules/schedule/import/actions";
import { applyCanonical } from "@/modules/schedule/import/apply";
import { parseMspProject } from "@/modules/schedule/import/msp-xml";
import { listTasks, updateTask } from "@/modules/tasks/store";

const SESSION = {
  sub: "user-1",
  email: "pm@example.com",
  full_name: "Pat Manager",
  org_id: "org-1",
  role_name: "Project Manager",
  status: "active",
} as Parameters<typeof rescheduleProject>[2]["session"];

function project(name: string) {
  return createProjectFromWizard({ org_id: "org-1", name, creator: { id: "user-1", name: "Pat Manager" } }).project;
}

const byTitle = (projectId: string, title: string) => {
  const t = listTasks(projectId).find((x) => x.title === title);
  if (!t) throw new Error(`no task ${title}`);
  return t;
};

async function edit(projectId: string, ops: GridOp[]) {
  const res = await applyGridEditsAction({ projectId, ops });
  if (!res.ok) throw new Error(res.message);
  return res;
}

/** Pour Fri 5 Mar 2027 (1 day); Cure 3ed from Fri 5 Mar, after Pour. */
async function pourAndCure(projectId: string) {
  await edit(projectId, [
    { op: "create", key: "k1", title: "Pour", parentId: null, beforeId: null, duration: "1", start: "2027-03-05" },
    { op: "create", key: "k2", title: "Cure", parentId: null, beforeId: null, duration: "3ed", start: "2027-03-05", predecessors: "1SS" },
  ]);
}

describe("elapsed durations in the Gantt table", () => {
  it("puts a 3ed task on the Elapsed calendar, over the weekend", async () => {
    const p = project("Elapsed entry");
    await pourAndCure(p.id);
    const cal = findElapsedCalendar(p.id);
    expect(cal?.hours_per_day).toBe(24);
    const cure = byTitle(p.id, "Cure");
    expect(cure).toMatchObject({ calendar_id: cal!.id, elapsed_duration: true, start_date: "2027-03-05", end_date: "2027-03-07" });
    expect(byTitle(p.id, "Pour").calendar_id ?? null).toBeNull();
  });

  it("takes hours, switches back on a working duration, and undoes both ways", async () => {
    const p = project("Elapsed switch");
    await pourAndCure(p.id);
    const cureId = byTitle(p.id, "Cure").id;
    await edit(p.id, [{ op: "duration", taskId: cureId, text: "36eh" }]);
    expect(byTitle(p.id, "Cure")).toMatchObject({ end_date: "2027-03-06", end_time: "12:00", elapsed_duration: true });

    const back = await edit(p.id, [{ op: "duration", taskId: cureId, text: "2d" }]);
    const working = byTitle(p.id, "Cure");
    expect(working.calendar_id ?? null).toBeNull();
    expect(Boolean(working.elapsed_duration)).toBe(false);
    expect(working.end_date).toBe("2027-03-08");

    await edit(p.id, back.undo);
    expect(byTitle(p.id, "Cure")).toMatchObject({
      calendar_id: findElapsedCalendar(p.id)!.id,
      elapsed_duration: true,
      end_date: "2027-03-06",
      end_time: "12:00",
    });
  });

  it("lets an automatic successor start on the Monday after a weekend cure", async () => {
    const p = project("Elapsed successor");
    await pourAndCure(p.id);
    await edit(p.id, [
      { op: "create", key: "k3", title: "Strip", parentId: null, beforeId: null, duration: "1", start: "2027-03-05", predecessors: "2" },
    ]);
    updateTask(byTitle(p.id, "Strip").id, { schedule_mode: "auto" });
    await rescheduleProject(p.id, "test", { session: SESSION });
    expect(byTitle(p.id, "Strip")).toMatchObject({ start_date: "2027-03-08", end_date: "2027-03-08" });
  });
});

describe("elapsed time in Project XML", () => {
  it("exports ed durations and eh lags, and reads them back the same", async () => {
    const p = project("Elapsed export");
    await pourAndCure(p.id);
    await edit(p.id, [
      { op: "create", key: "k3", title: "Strip", parentId: null, beforeId: null, duration: "1", start: "2027-03-08", predecessors: "2FS+12eh" },
    ]);
    const out = await exportScheduleXmlAction(p.id);
    if (!out.ok) throw new Error(out.error);
    const cure = /<Task>[\s\S]*?<Name>Cure<\/Name>[\s\S]*?<\/Task>/.exec(out.xml)![0];
    expect(cure).toContain("<Start>2027-03-05T00:00:00</Start>");
    expect(cure).toContain("<Finish>2027-03-08T00:00:00</Finish>");
    expect(cure).toContain("<Duration>PT72H0M0S</Duration>");
    expect(cure).toContain("<DurationFormat>8</DurationFormat>");
    expect(cure).not.toContain("<CalendarUID>");
    const strip = /<Task>[\s\S]*?<Name>Strip<\/Name>[\s\S]*?<\/Task>/.exec(out.xml)![0];
    expect(strip).toContain("<LagFormat>6</LagFormat>");
    expect(out.projectCheck.errors).toBe(0);

    const parsed = parseMspProject(out.xml);
    const pc = parsed.tasks.find((t) => t.name === "Cure")!;
    expect(pc).toMatchObject({ elapsedDuration: true, start: "2027-03-05", finish: "2027-03-07" });
    const ps = parsed.tasks.find((t) => t.name === "Strip")!;
    expect(ps.predecessors[0]).toMatchObject({ lagHours: 12, lagElapsed: "eh" });

    const q = project("Elapsed import");
    applyCanonical({ org_id: "org-1", project_id: q.id, filename: "elapsed.xml", actor: { id: "user-1", name: "Pat" }, parsed });
    const imported = byTitle(q.id, "Cure");
    expect(imported).toMatchObject({
      calendar_id: findElapsedCalendar(q.id)!.id,
      elapsed_duration: true,
      start_date: "2027-03-05",
      end_date: "2027-03-07",
    });
    expect(imported.start_time ?? null).toBeNull();
    expect(imported.end_time ?? null).toBeNull();
    expect(byTitle(q.id, "Strip").dependencies?.[0]).toMatchObject({ lag_unit: "eh", lag_hours: 12 });
  });
});
