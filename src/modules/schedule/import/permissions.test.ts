import { beforeEach, describe, expect, it, vi } from "vitest";

const { required } = vi.hoisted(() => ({
  required: [] as { key: string; projectId?: string | null }[],
}));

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

vi.mock("@/lib/permissions/check", () => ({
  requirePermission: async (
    _s: unknown,
    key: string,
    opts?: { projectId?: string | null }
  ) => {
    required.push({ key, projectId: opts?.projectId ?? null });
  },
}));

vi.mock("@/lib/audit/log", () => ({
  logAudit: async () => undefined,
}));

vi.mock("next/cache", () => ({
  revalidatePath: () => undefined,
}));

vi.mock("@/lib/persistence/sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/persistence/sync")>();
  return {
    ...actual,
    flushPersistence: async () => undefined,
  };
});

vi.mock("@/modules/projects/resolve", () => ({
  projectForSession: () => ({
    id: "proj-1",
    org_id: "org-1",
    name: "Demo",
    code: "D1",
  }),
}));

vi.mock("@/modules/projects/store", () => ({
  getProject: () => ({
    id: "proj-1",
    org_id: "org-1",
    name: "Demo",
    code: "D1",
  }),
  autoWbsNumberingEnabled: () => true,
  createProjectFromWizard: () => {
    throw new Error("not used");
  },
}));

vi.mock("@/modules/tasks/store", () => ({
  listTasks: () => [],
}));

vi.mock("@/modules/schedule/import/store", () => ({
  listCalendars: () => [],
  listResources: () => [],
  listAssignments: () => [],
  withTypedDays: () => [],
  assignmentDaysByAssignment: () => new Map(),
  overallocCalendars: () => ({}),
  listProjectResourceRates: () => [],
  lastImportBatch: () => null,
  projectWorkCalendar: () => null,
  updateCalendar: () => null,
  updateResource: () => null,
  setTaskAssignments: () => undefined,
}));

vi.mock("@/modules/schedule/import/apply", () => ({
  applyCanonical: () => ({
    created: 0,
    updated: 0,
    replaced: 0,
    calendars: 0,
    resources: 0,
    backup: null,
  }),
  undoLastImport: () => ({
    ok: true as const,
    filename: "x.xml",
    deleted: 0,
  }),
}));

vi.mock("@/modules/schedule/import/parse", () => ({
  parseSchedule: () => ({
    ok: false as const,
    error: "stop after permission",
  }),
}));

vi.mock("@/modules/schedule/import/diff", () => ({
  diffScheduleImport: () => ({
    added: [],
    removed: [],
    modified: [],
    unchanged: [],
  }),
}));

vi.mock("@/modules/schedule/import/selective-apply", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/modules/schedule/import/selective-apply")
    >();
  return {
    ...actual,
    applyScheduleDiffSelection: () => ({
      created: 0,
      updated: 0,
      removed: 0,
      skipped: 0,
      rejected: 0,
      appliedChangeIds: [],
      skippedChangeIds: [],
    }),
  };
});

import {
  applyScheduleDiffSelectionAction,
  applyScheduleImportAction,
  createProjectFromImportAction,
  diffScheduleImportAction,
  exportScheduleXmlAction,
  previewScheduleImportAction,
  undoScheduleImportAction,
} from "@/modules/schedule/import/actions";

describe("schedule import/export permission keys", () => {
  beforeEach(() => {
    required.length = 0;
  });

  it("preview on a project requires schedule.import", async () => {
    const fd = new FormData();
    fd.set("project_id", "proj-1");
    fd.set("file", new File(["<Project/>"], "x.xml", { type: "text/xml" }));
    await previewScheduleImportAction(fd);
    expect(required.map((r) => r.key)).toEqual(["schedule.import"]);
    expect(required[0]?.projectId).toBe("proj-1");
  });

  it("apply / diff / selective / undo require schedule.import", async () => {
    await applyScheduleImportAction({
      projectId: "proj-1",
      filename: "x.xml",
      payloadB64: Buffer.from("x").toString("base64"),
    });
    expect(required.at(-1)?.key).toBe("schedule.import");

    required.length = 0;
    await diffScheduleImportAction({
      projectId: "proj-1",
      filename: "x.xml",
      payloadB64: Buffer.from("x").toString("base64"),
    });
    expect(required.at(-1)?.key).toBe("schedule.import");

    required.length = 0;
    await applyScheduleDiffSelectionAction({
      projectId: "proj-1",
      filename: "x.xml",
      payloadB64: Buffer.from("x").toString("base64"),
      selection: { mode: "reject_all" },
    });
    expect(required.at(-1)?.key).toBe("schedule.import");

    required.length = 0;
    await undoScheduleImportAction("proj-1");
    expect(required.at(-1)?.key).toBe("schedule.import");
  });

  it("create-from-import requires projects.create and schedule.import", async () => {
    await createProjectFromImportAction({
      filename: "x.xml",
      payloadB64: Buffer.from("x").toString("base64"),
    });
    expect(required.map((r) => r.key)).toEqual([
      "projects.create",
      "schedule.import",
    ]);
  });

  it("export requires schedule.export (not schedule.view)", async () => {
    await exportScheduleXmlAction("proj-1");
    expect(required.map((r) => r.key)).toEqual(["schedule.export"]);
    expect(required.some((r) => r.key === "schedule.view")).toBe(false);
  });
});
