import { beforeEach, describe, expect, it, vi } from "vitest";

const { flushed, revalidated } = vi.hoisted(() => ({
  flushed: { n: 0 },
  revalidated: [] as string[],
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
  requirePermission: async () => undefined,
}));
vi.mock("@/lib/audit/log", () => ({
  logAudit: async () => undefined,
}));
vi.mock("next/cache", () => ({
  revalidatePath: (p: string) => {
    revalidated.push(p);
  },
}));
vi.mock("@/lib/persistence/sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/persistence/sync")>();
  return {
    ...actual,
    flushPersistence: async () => {
      flushed.n += 1;
    },
  };
});

import { getProject } from "@/modules/projects/store";
import {
  applyScheduleImportAction,
  createProjectFromImportAction,
} from "@/modules/schedule/import/actions";
import { sampleMspXml } from "@/modules/schedule/import/msp-xml";
import { listTasks } from "@/modules/tasks/store";

function payload(stamp: string) {
  const xml = sampleMspXml(stamp);
  return {
    filename: `${stamp}.xml`,
    payloadB64: Buffer.from(xml).toString("base64"),
  };
}

describe("schedule import actions commit before redirect", () => {
  beforeEach(() => {
    flushed.n = 0;
    revalidated.length = 0;
  });

  it("createProjectFromImportAction flushes SQL before returning the project id", async () => {
    const res = await createProjectFromImportAction(payload("Commit"));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(flushed.n).toBeGreaterThanOrEqual(1);
    expect(getProject(res.project.id)?.name).toMatch(/Commit/);
    expect(listTasks(res.project.id).length).toBeGreaterThan(0);
    expect(revalidated).toContain(`/projects/${res.project.id}/schedule`);
  });

  it("applyScheduleImportAction flushes SQL before returning", async () => {
    const created = await createProjectFromImportAction(payload("ApplyFlush"));
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    flushed.n = 0;
    const res = await applyScheduleImportAction({
      projectId: created.project.id,
      ...payload("ApplyFlush"),
      mode: "match",
    });
    expect(res.ok).toBe(true);
    expect(flushed.n).toBeGreaterThanOrEqual(1);
  });
});
