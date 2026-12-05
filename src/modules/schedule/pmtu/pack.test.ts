import { describe, expect, it } from "vitest";

import { createProjectFromWizard } from "@/modules/projects/store";
import { createCostCode, getCostCode } from "@/modules/budget/store";
import {
  addAssignment,
  addCalendar,
  addResource,
  listAssignments,
  listResourceRates,
  listResources,
  setResourceRates,
} from "@/modules/schedule/import/store";
import { createBaseline } from "@/modules/schedule/baselines";
import { packPmtuSchedule } from "@/modules/schedule/pmtu/pack";
import { unpackPmtu } from "@/modules/schedule/pmtu/unpack";
import { restorePmtuPackage } from "@/modules/schedule/pmtu/restore";
import { PMTU_FORMAT_VERSION } from "@/modules/schedule/pmtu/types";
import { createTask, listTasks } from "@/modules/tasks/store";
import {
  assertSafeZipPath,
  zipEntries,
  zipUnsafeForTests,
} from "@/modules/schedule/pmtu/zip-safe";
import { sha256Digest } from "@/modules/schedule/pmtu/checksum";

function seedProject(stamp: string) {
  const { project } = createProjectFromWizard({
    org_id: "org-pmtu-1",
    name: `PMTU ${stamp}`,
    code: `PMTU-${stamp.slice(0, 6)}`,
    creator: { id: "user-pmtu", name: "Pat" },
  });
  const calId = crypto.randomUUID();
  addCalendar({
    id: calId,
    org_id: project.org_id,
    project_id: project.id,
    msp_uid: 1,
    name: "Standard",
    is_project_calendar: true,
    hours_per_day: 8,
    weekdays: [
      { day: 0, working: false },
      { day: 1, working: true },
      { day: 2, working: true },
      { day: 3, working: true },
      { day: 4, working: true },
      { day: 5, working: true },
      { day: 6, working: false },
    ],
    exceptions: [],
  });
  const resId = crypto.randomUUID();
  addResource({
    id: resId,
    org_id: project.org_id,
    project_id: project.id,
    msp_uid: 1,
    name: "Crew A",
    type: "work",
    user_id: "should-not-export",
    calendar_id: calId,
    max_units: 1,
    standard_rate: 85,
    cost_per_use: 250,
    // A cost code from another org is dropped on restore.
    cost_code_id: "not-in-target-org",
  });
  setResourceRates(
    { id: resId, org_id: project.org_id, project_id: project.id },
    [
      { effective_from: null, standard_rate: 85, overtime_rate: null },
      { effective_from: "2026-03-15", standard_rate: 95, overtime_rate: 140 },
    ],
    "2026-03-01"
  );
  // Saved before rate tables: a standard rate and no rows.
  addResource({
    id: crypto.randomUUID(),
    org_id: project.org_id,
    project_id: project.id,
    msp_uid: 2,
    name: "Pump",
    type: "work",
    user_id: null,
    calendar_id: null,
    standard_rate: 40,
  });
  const piles = createCostCode({ org_id: project.org_id, code: "03-310", name: "Piling" });
  const t1 = createTask({
    org_id: project.org_id,
    project_id: project.id,
    title: "Mobilise",
    start_date: "2026-03-01",
    end_date: "2026-03-05",
    wbs_code: "1",
    auto_wbs: false,
    calendar_id: calId,
  });
  const t2 = createTask({
    org_id: project.org_id,
    project_id: project.id,
    title: "Piling",
    start_date: "2026-03-06",
    end_date: "2026-03-20",
    wbs_code: "2",
    auto_wbs: false,
    dependencies: [
      { depends_on_task_id: t1.id, type: "FS", lag_days: 0 },
    ],
    effort_type: "fixed_work",
    effort_driven: true,
    work_hours: 88,
    production_rate: 12.5,
    cost_code_id: piles.id,
  });
  addAssignment({
    id: crypto.randomUUID(),
    org_id: project.org_id,
    project_id: project.id,
    task_id: t2.id,
    resource_id: resId,
    units: 1,
    work_hours: 88,
  });
  createBaseline(project.id, "BL1", [t1, t2]);
  return project;
}

describe("pmtu pack/unpack", () => {
  it("round-trips schedule package with checksums", () => {
    const project = seedProject(`R${Date.now()}`);
    const packed = packPmtuSchedule(project);
    expect(packed.filename).toMatch(/\.pmtu$/);
    expect(packed.manifest.formatVersion).toBe(PMTU_FORMAT_VERSION);
    expect(packed.manifest.mode).toBe("schedule-only");
    expect(packed.manifest.checksums["schedule/tasks.json"]).toMatch(
      /^sha256:[a-f0-9]{64}$/
    );

    const unpacked = unpackPmtu(packed.bytes);
    expect(unpacked.manifest.projectId).toBe(project.id);
    expect(unpacked.files.has("files/index.json")).toBe(true);

    const resources = JSON.parse(
      new TextDecoder().decode(unpacked.files.get("schedule/resources.json")!)
    ) as { user_id: null }[];
    expect(resources.every((r) => r.user_id === null)).toBe(true);

    const restored = restorePmtuPackage({
      archive: packed.bytes,
      org_id: "org-pmtu-1",
      actor: { id: "user-pmtu", name: "Pat" },
      mode: "create",
      filename: packed.filename,
    });
    expect(restored.created).toBe(2);
    expect(restored.calendars).toBe(1);
    expect(restored.resources).toBe(2);
    expect(restored.assignments).toBe(1);
    expect(restored.baselines).toBeGreaterThanOrEqual(1);
    expect(listTasks(restored.project.id).map((t) => t.title).sort()).toEqual([
      "Mobilise",
      "Piling",
    ]);
    const piling = listTasks(restored.project.id).find((t) => t.title === "Piling")!;
    expect(piling.dependencies[0]?.depends_on_task_id).toBeTruthy();
    expect({
      type: piling.effort_type,
      driven: piling.effort_driven,
      work: piling.work_hours,
      rate: piling.production_rate,
    }).toEqual({ type: "fixed_work", driven: true, work: 88, rate: 12.5 });
    const crew = listResources(restored.project.id).find((r) => r.name === "Crew A")!;
    expect({ rate: crew.standard_rate, perUse: crew.cost_per_use, code: crew.cost_code_id }).toEqual({
      rate: 85,
      perUse: 250,
      code: null,
    });
    // The rate table comes back whole; a resource with none gets its rate as the first row.
    const rows = (id: string) =>
      listResourceRates(id).map((r) => [r.effective_from, r.standard_rate, r.overtime_rate ?? null]);
    expect(rows(crew.id)).toEqual([
      [null, 85, null],
      ["2026-03-15", 95, 140],
    ]);
    const pump = listResources(restored.project.id).find((r) => r.name === "Pump")!;
    expect(rows(pump.id)).toEqual([[null, 40, null]]);
    // The task's cost code is in the target org, so it is kept.
    expect(getCostCode(piling.cost_code_id ?? "")?.code).toBe("03-310");
    expect(listAssignments(restored.project.id)[0]?.work_hours).toBe(88);
  });

  it("rejects zip-slip paths", () => {
    expect(() => assertSafeZipPath("../etc/passwd")).toThrow(/Unsafe/);
    expect(() => assertSafeZipPath("/etc/passwd")).toThrow(/Unsafe/);
    expect(() => assertSafeZipPath("schedule/../../secret")).toThrow(/Unsafe/);

    const evil = zipUnsafeForTests({
      "../evil.json": '{"x":1}',
      "manifest.json": "{}",
    });
    expect(() => unpackPmtu(evil)).toThrow(/Unsafe|Invalid|Schema/);
  });

  it("rejects checksum mismatch", () => {
    const project = seedProject(`C${Date.now()}`);
    const packed = packPmtuSchedule(project);
    const unpacked = unpackPmtu(packed.bytes);
    const tasks = unpacked.files.get("schedule/tasks.json")!;
    const tampered = new Uint8Array(tasks);
    tampered[0] = tampered[0]! ^ 0xff;

    // Rebuild zip with tampered tasks but original manifest checksums.
    const files: Record<string, Uint8Array> = {};
    for (const [k, v] of unpacked.files) {
      files[k] = k === "schedule/tasks.json" ? tampered : v;
    }
    const bad = zipEntries(files);
    expect(() => unpackPmtu(bad)).toThrow(/Checksum mismatch/);
    expect(sha256Digest(tampered)).not.toBe(sha256Digest(tasks));
  });
});
