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

vi.mock("@/lib/events/emit", () => ({
  emitEvent: async () => undefined,
}));

vi.mock("@/modules/projects/resolve", () => ({
  projectForSession: (_s: unknown, id: unknown) =>
    id
      ? { id: String(id), org_id: "org-1", name: "Demo", code: "D1" }
      : null,
  bundleProjectForSession: () => null,
}));

vi.mock("@/lib/files/store", () => ({
  isUpload: () => false,
  saveUpload: async () => {
    throw new Error("not used");
  },
  getFileObject: () => null,
  readFileBytes: () => null,
}));

vi.mock("@/modules/scale/store", () => ({
  getImport: () => ({
    id: "job-1",
    org_id: "org-1",
    project_id: "proj-1",
    file_id: "file-1",
    status: "parsed",
    filename: "plan.xml",
  }),
  queueImport: () => {
    throw new Error("not used");
  },
  markImportApplied: () => null,
  scaleBundle: () => ({}),
}));

import {
  applyImportAction,
  queueImportAction,
} from "@/modules/scale/actions";

describe("Scale schedule import permissions", () => {
  beforeEach(() => {
    required.length = 0;
  });

  it("queueImportAction requires schedule.import (not projects.edit)", async () => {
    const fd = new FormData();
    fd.set("project_id", "proj-1");
    await queueImportAction(fd);
    expect(required.map((r) => r.key)).toEqual(["schedule.import"]);
    expect(required.some((r) => r.key === "projects.edit")).toBe(false);
  });

  it("applyImportAction requires schedule.import (not projects.edit)", async () => {
    await applyImportAction("job-1");
    expect(required.map((r) => r.key)).toEqual(["schedule.import"]);
    expect(required[0]?.projectId).toBe("proj-1");
    expect(required.some((r) => r.key === "projects.edit")).toBe(false);
  });
});
