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
vi.mock("@/lib/audit/log", () => ({ logAudit: async () => undefined }));
vi.mock("@/lib/events/emit", () => ({ emitEvent: async () => undefined }));
vi.mock("@/modules/notifications/engine", () => ({ notifyTaskUpdated: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/persistence/sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/persistence/sync")>();
  return { ...actual, flushPersistence: async () => undefined, reloadSqlCollections: async () => undefined };
});

import { projectScheduleCost } from "@/modules/budget/schedule-cost";
import { createProjectFromWizard } from "@/modules/projects/store";
import { applyGridEditsAction, type GridOp } from "@/modules/schedule/grid-actions";
import {
  createScheduleResourceAction,
  exportScheduleXmlAction,
  resourceRatesAction,
  setTaskAssignmentsAction,
  updateScheduleResourceAction,
} from "@/modules/schedule/import/actions";
import { applyCanonical } from "@/modules/schedule/import/apply";
import { parseMspProject } from "@/modules/schedule/import/msp-xml";
import { listAssignments, listResourceRates, listResources } from "@/modules/schedule/import/store";
import { collectScheduleSnapshot } from "@/modules/schedule/pmtu/snapshot";
import { listTasks } from "@/modules/tasks/store";

function project(name: string) {
  return createProjectFromWizard({ org_id: "org-1", name, creator: { id: "user-1", name: "Pat Manager" } }).project;
}

async function edit(projectId: string, ops: GridOp[]) {
  const res = await applyGridEditsAction({ projectId, ops });
  if (!res.ok) throw new Error(res.message);
}

const taskId = (projectId: string, title: string) => listTasks(projectId).find((t) => t.title === title)!.id;

describe("availability and rate tables A–E, saved, costed and in Project XML (1.40)", () => {
  it("a gang that grows, a night rate on table B, exported and imported back", async () => {
    const p = project("Availability export");
    // Mon 1 → Fri 5 Mar 2027.
    await edit(p.id, [{ op: "create", key: "k1", title: "Night pour", parentId: null, beforeId: null, duration: "5", start: "2027-03-01" }]);
    const made = await createScheduleResourceAction({
      projectId: p.id,
      name: "Concrete gang",
      type: "work",
      max_units: 2,
      rates: [{ effective_from: null, standard_rate: 100, overtime_rate: null }],
      other_rates: { B: [{ effective_from: null, standard_rate: 150, overtime_rate: null }] },
      availability: [
        { from: null, to: "2027-03-07", units: 2 },
        { from: "2027-03-08", to: null, units: 6 },
      ],
    });
    if (!made.ok) throw new Error(made.error);
    expect(made.resource.availability).toEqual([
      { from: null, to: "2027-03-07", units: 2 },
      { from: "2027-03-08", to: null, units: 6 },
    ]);
    expect(listResourceRates(made.resource.id, "B").map((r) => r.standard_rate)).toEqual([150]);
    expect(listResourceRates(made.resource.id).map((r) => r.standard_rate)).toEqual([100]);
    const read = await resourceRatesAction(made.resource.id);
    expect(read.ok && read.otherRates).toEqual({ B: [{ effective_from: null, standard_rate: 150, overtime_rate: null }] });

    // Overlapping periods are refused.
    const bad = await updateScheduleResourceAction({
      resourceId: made.resource.id,
      availability: [
        { from: null, to: "2027-03-08", units: 2 },
        { from: "2027-03-08", to: null, units: 6 },
      ],
    });
    expect(bad.ok).toBe(false);

    const pour = taskId(p.id, "Night pour");
    const set = await setTaskAssignmentsAction({
      taskId: pour,
      rows: [{ resource_id: made.resource.id, units: 1, work_hours: 40, rate_table: "B" }],
    });
    if (!set.ok) throw new Error(set.error);
    expect(listAssignments(p.id, pour)[0]!.rate_table).toBe("B");
    expect(projectScheduleCost(p.id).byTask[pour]).toBe(6000);

    const out = await exportScheduleXmlAction(p.id);
    if (!out.ok) throw new Error(out.error);
    expect(out.projectCheck.errors).toBe(0);
    const res = /<Resource>(?:(?!<\/Resource>)[\s\S])*?<Name>Concrete gang<\/Name>[\s\S]*?<\/Resource>/.exec(out.xml)![0];
    expect(res).toContain("<MaxUnits>2</MaxUnits>");
    expect(res).toMatch(/<AvailabilityPeriod>\s*<AvailableFrom>1984-01-01T00:00:00<\/AvailableFrom>\s*<AvailableTo>2027-03-07T23:59:00<\/AvailableTo>\s*<AvailableUnits>2<\/AvailableUnits>/);
    expect(res).toMatch(/<RateTable>1<\/RateTable>\s*<StandardRate>150<\/StandardRate>/);
    expect(out.xml).toContain("<CostRateTable>1</CostRateTable>");

    const parsed = parseMspProject(out.xml);
    expect(JSON.stringify(parsed.unsupported)).not.toMatch(/Availab|CostRateTable/);
    const pr = parsed.resources.find((r) => r.name === "Concrete gang")!;
    expect(pr.availability).toEqual([
      { from: null, to: "2027-03-07", units: 2 },
      { from: "2027-03-08", to: null, units: 6 },
    ]);
    expect(pr.otherRates?.B?.map((r) => r.standardRate)).toEqual([150]);
    expect(parsed.assignments[0]!.rateTable).toBe("B");

    const q = project("Availability import");
    applyCanonical({ org_id: "org-1", project_id: q.id, filename: "plan.xml", actor: { id: "user-1", name: "Pat" }, parsed });
    const gang = listResources(q.id).find((r) => r.name === "Concrete gang")!;
    expect(gang.availability?.map((x) => x.units)).toEqual([2, 6]);
    expect(listResourceRates(gang.id, "B").map((r) => r.standard_rate)).toEqual([150]);
    const qPour = taskId(q.id, "Night pour");
    expect(listAssignments(q.id, qPour)[0]!.rate_table).toBe("B");
    expect(projectScheduleCost(q.id).byTask[qPour]).toBe(6000);

    // A backup keeps all of it.
    const snap = collectScheduleSnapshot(p);
    const sr = snap.resources.find((r) => r.name === "Concrete gang")!;
    expect(sr.availability).toHaveLength(2);
    expect(sr.rates.map((r) => [r.rate_table ?? "A", r.standard_rate])).toEqual([["A", 100], ["B", 150]]);
    expect(snap.assignments[0]!.rate_table).toBe("B");
  });
});
