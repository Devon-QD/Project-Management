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
import { computeBuiltinFieldValues } from "@/modules/custom-fields/compute";
import { saveBaselineAction } from "@/modules/schedule/actions";
import { baselineInSlot, listBaselines } from "@/modules/schedule/baselines";
import { applyGridEditsAction, type GridOp } from "@/modules/schedule/grid-actions";
import { exportScheduleXmlAction } from "@/modules/schedule/import/actions";
import { applyCanonical } from "@/modules/schedule/import/apply";
import { parseMspProject } from "@/modules/schedule/import/msp-xml";
import { listTasks, updateTask } from "@/modules/tasks/store";

function project(name: string) {
  return createProjectFromWizard({ org_id: "org-1", name, creator: { id: "user-1", name: "Pat Manager" } }).project;
}

const byTitle = (projectId: string, title: string) => {
  const t = listTasks(projectId).find((x) => x.title === title);
  if (!t) throw new Error(`no task ${title}`);
  return t;
};

async function edit(projectId: string, ops: GridOp[], reason?: string) {
  const res = await applyGridEditsAction({ projectId, ops, reason });
  if (!res.ok) throw new Error(res.message);
  return res;
}

const taskXml = (xml: string, name: string) =>
  new RegExp(`<Task>(?:(?!</Task>)[\\s\\S])*?<Name>${name}</Name>[\\s\\S]*?</Task>`).exec(xml)![0];
const baselineBlocks = (task: string) => [...task.matchAll(/<Baseline>([\s\S]*?)<\/Baseline>/g)].map((m) => m[1]!);

describe("Project's baselines in XML (1.38)", () => {
  it("writes Baseline and Baseline 1 with duration, work and cost, and an import brings both back", async () => {
    const p = project("Baselines export");
    await edit(p.id, [
      { op: "create", key: "k1", title: "Dig", parentId: null, beforeId: null, duration: "5", start: "2027-03-01" },
      { op: "create", key: "k2", title: "Pour", parentId: null, beforeId: null, duration: "3", start: "2027-03-08", predecessors: "1" },
    ]);
    updateTask(byTitle(p.id, "Dig").id, { work_hours: 40 });
    // Dig's duration as the Duration field gives it (hours at 8 a day in the export).
    const days = computeBuiltinFieldValues(p.id, [byTitle(p.id, "Dig")], ["@duration"]).values["@duration"]![0] as number;
    const durationTag = `<Duration>PT${days * 8}H0M0S</Duration>`;
    const tender = await saveBaselineAction(p.id, "Tender", 1);
    const contract = await saveBaselineAction(p.id, "Contract", 0);
    if (!tender.ok || !contract.ok) throw new Error("baseline not saved");
    expect(baselineInSlot(p.id, 1)?.name).toBe("Tender");
    // The Gantt gets dates only; what was kept stays on the server.
    expect(tender.baseline.costs).toBeNull();
    expect(baselineInSlot(p.id, 1)?.tasks.find((t) => t.id === byTitle(p.id, "Dig").id)).toMatchObject({ work: 40 });

    // Dig slips to 7 days after both were saved.
    await edit(p.id, [{ op: "duration", taskId: byTitle(p.id, "Dig").id, text: "7" }], "Rock");

    const out = await exportScheduleXmlAction(p.id);
    if (!out.ok) throw new Error(out.error);
    expect(out.projectCheck.errors).toBe(0);
    const dig = baselineBlocks(taskXml(out.xml, "Dig"));
    expect(dig.map((b) => /<Number>(\d+)<\/Number>/.exec(b)![1])).toEqual(["0", "1"]);
    for (const b of dig) {
      expect(b).toContain("<Start>2027-03-01T08:00:00</Start>");
      expect(b).toContain("<Finish>2027-03-05T17:00:00</Finish>");
      expect(b).toContain(durationTag);
      expect(b).toContain("<Work>PT40H0M0S</Work>");
      expect(b).toContain("<Cost>0</Cost>");
    }
    // Schema order inside a baseline: Number, Start, Finish, Duration, DurationFormat, Work, Cost.
    expect(dig[1]!.replace(/>[^<]*</g, "><").replace(/\s+/g, "")).toBe(
      "<Number></Number><Start></Start><Finish></Finish><Duration></Duration><DurationFormat></DurationFormat><Work></Work><Cost></Cost>"
    );

    const parsed = parseMspProject(out.xml);
    expect(JSON.stringify(parsed.unsupported)).not.toContain("Baselines 1");
    const pd = parsed.tasks.find((t) => t.name === "Dig")!;
    expect(pd.baselines?.map((b) => b.number)).toEqual([0, 1]);
    expect(pd.baselines?.[1]).toMatchObject({ start: "2027-03-01", finish: "2027-03-05", durationHours: days * 8, workHours: 40, cost: 0 });

    const q = project("Baselines import");
    applyCanonical({ org_id: "org-1", project_id: q.id, filename: "plan.xml", actor: { id: "user-1", name: "Pat" }, parsed });
    const list = listBaselines(q.id);
    expect(list.map((b) => [b.name, b.slot])).toEqual([
      ["Baseline 1 · plan.xml", 1],
      ["Imported · plan.xml", 0],
    ]);
    const digId = byTitle(q.id, "Dig").id;
    for (const b of list) {
      expect(b.tasks.find((t) => t.id === digId)).toMatchObject({
        start_date: "2027-03-01",
        end_date: "2027-03-05",
        duration: days,
        work: 40,
        cost: 0,
      });
    }
    // The file's own baseline: earned value costs its dates (no cost by day in the file).
    expect(list[1]!.costs).toBeNull();
  });

  it("reads Baseline 1–10 blocks in any order and keeps the first of each number", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <MinutesPerDay>480</MinutesPerDay>
  <Tasks>
    <Task>
      <UID>1</UID><ID>1</ID><Name>Frame</Name><OutlineLevel>1</OutlineLevel>
      <Start>2027-04-05T08:00:00</Start><Finish>2027-04-09T17:00:00</Finish>
      <Baseline><Number>3</Number><Start>2027-04-12T08:00:00</Start><Finish>2027-04-16T17:00:00</Finish><Cost>125050</Cost></Baseline>
      <Baseline><Number>0</Number><Start>2027-04-05T08:00:00</Start><Finish>2027-04-09T17:00:00</Finish><Work>PT80H0M0S</Work></Baseline>
      <Baseline><Number>3</Number><Start>2027-05-01T08:00:00</Start></Baseline>
      <Baseline><Number>11</Number><Start>2027-05-01T08:00:00</Start></Baseline>
    </Task>
  </Tasks>
</Project>`;
    const t = parseMspProject(xml).tasks.find((x) => x.name === "Frame")!;
    expect(t.baselineStart).toBe("2027-04-05");
    expect(t.baselines).toEqual([
      { number: 0, start: "2027-04-05", finish: "2027-04-09", durationHours: null, workHours: 80, cost: null },
      { number: 3, start: "2027-04-12", finish: "2027-04-16", durationHours: null, workHours: null, cost: 1250.5 },
    ]);
  });
});
