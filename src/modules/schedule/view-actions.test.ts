import { beforeEach, describe, expect, it, vi } from "vitest";

const { who, audits, denials } = vi.hoisted(() => ({
  /** Current user and whether they may edit this project's schedule. */
  who: { sub: "ann", edit: true, write: true },
  audits: [] as { action: string; entity_type: string; entity_id?: string | null; changed_fields?: string[]; before_data?: unknown; after_data?: unknown }[],
  denials: [] as string[],
}));

vi.mock("@/modules/auth/actions", () => ({
  requireSession: async () => ({
    sub: who.sub,
    email: `${who.sub}@example.com`,
    full_name: who.sub,
    org_id: "org-views-act",
    role_id: "role",
    role_name: "Project Manager",
    status: "active",
  }),
}));
vi.mock("@/lib/permissions/check", () => ({
  hasPermission: (_s: unknown, key: string) => key !== "schedule.edit" || who.edit,
  requirePermission: async (_s: unknown, key: string) => {
    if (key === "schedule.edit" && !who.edit) {
      denials.push(key);
      throw new Error(`Permission denied: ${key}`);
    }
  },
}));
vi.mock("@/lib/permissions/project-acl", () => ({
  canViewProject: () => true,
  canWriteProject: () => who.write,
}));
vi.mock("@/lib/audit/log", () => ({
  logAudit: async (row: (typeof audits)[number]) => {
    audits.push(row);
  },
}));

import { createProjectFromWizard } from "@/modules/projects/store";
import {
  deleteScheduleViewAction,
  listScheduleViewsAction,
  saveScheduleViewAction,
  updateScheduleViewAction,
} from "@/modules/schedule/view-actions";
import { defaultViewSettings, type GanttViewSettings } from "@/modules/schedule/view-settings";

function newProject() {
  return createProjectFromWizard({
    org_id: "org-views-act",
    name: `Views ${Math.random().toString(36).slice(2, 8)}`,
    creator: { id: "ann", name: "Ann" },
  }).project;
}

const meeting: GanttViewSettings = {
  ...defaultViewSettings(),
  filter: "critical",
  zoom: "month",
  columns: ["start", "finish", "duration"],
  window: { from: "2026-03-01", to: "2026-06-30" },
  baseline: false,
};

function as(sub: string, edit = true, write = true) {
  who.sub = sub;
  who.edit = edit;
  who.write = write;
}

describe("saved view actions", () => {
  beforeEach(() => {
    as("ann");
    audits.length = 0;
    denials.length = 0;
  });

  it("saves a shared view that the team can pick and apply", async () => {
    const p = newProject();
    const saved = await saveScheduleViewAction({
      projectId: p.id,
      name: "Site meeting",
      shared: true,
      settings: meeting,
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.view).toMatchObject({ name: "Site meeting", shared: true, owner: "ann", canChange: true });
    expect(audits).toEqual([
      expect.objectContaining({
        action: "create",
        entity_type: "schedule_view",
        entity_id: saved.view.id,
        after_data: expect.objectContaining({ shared: true, settings: meeting }),
      }),
    ]);

    // A teammate who can only view the schedule sees it and gets the same settings.
    as("bob", false);
    const list = await listScheduleViewsAction(p.id);
    expect(list.ok && list.canShare).toBe(false);
    const picked = list.ok ? list.views.find((v) => v.name === "Site meeting") : undefined;
    expect(picked?.settings).toEqual(meeting);
    expect(picked?.canChange).toBe(false);
  });

  it("needs schedule.edit to save, change or delete a shared view", async () => {
    const p = newProject();
    as("bob", false);
    const refused = await saveScheduleViewAction({ projectId: p.id, name: "Team", shared: true, settings: meeting });
    expect(refused).toEqual({ ok: false, error: expect.stringMatching(/edit the schedule/) });
    expect(denials).toEqual(["schedule.edit"]);
    // A view-only member can still keep a private view.
    const own = await saveScheduleViewAction({ projectId: p.id, name: "Mine", shared: false, settings: meeting });
    expect(own.ok).toBe(true);

    // Write access to the project counts too.
    as("cat", true, false);
    expect((await saveScheduleViewAction({ projectId: p.id, name: "T", shared: true, settings: meeting })).ok).toBe(false);

    as("ann");
    const team = await saveScheduleViewAction({ projectId: p.id, name: "Team", shared: true, settings: meeting });
    if (!team.ok) throw new Error(team.error);
    as("bob", false);
    expect((await updateScheduleViewAction({ viewId: team.view.id, name: "Bob's now" })).ok).toBe(false);
    expect((await deleteScheduleViewAction(team.view.id)).ok).toBe(false);
    // Any schedule editor may change the team's view, not just whoever saved it.
    as("dan", true);
    const renamed = await updateScheduleViewAction({ viewId: team.view.id, name: "Team (weekly)" });
    expect(renamed.ok && renamed.view.name).toBe("Team (weekly)");
  });

  it("private views belong to their owner", async () => {
    const p = newProject();
    const mine = await saveScheduleViewAction({ projectId: p.id, name: "Ann only", shared: false, settings: meeting });
    if (!mine.ok) throw new Error(mine.error);
    as("bob", true);
    const list = await listScheduleViewsAction(p.id);
    expect(list.ok && list.views.map((v) => v.name)).toEqual([]);
    // Even a schedule editor can't touch it, and isn't told it exists.
    expect(await updateScheduleViewAction({ viewId: mine.view.id, name: "x" })).toEqual({
      ok: false,
      error: "View not found.",
    });
    expect(await deleteScheduleViewAction(mine.view.id)).toEqual({ ok: false, error: "View not found." });
    as("ann", false);
    const del = await deleteScheduleViewAction(mine.view.id);
    expect(del.ok).toBe(true);
    expect(audits.at(-1)).toMatchObject({ action: "delete", entity_id: mine.view.id });
  });

  it("updates a view with the current setup and audits what changed", async () => {
    const p = newProject();
    const v = await saveScheduleViewAction({ projectId: p.id, name: "Weekly", shared: true, settings: meeting });
    if (!v.ok) throw new Error(v.error);
    audits.length = 0;
    const same = await updateScheduleViewAction({ viewId: v.view.id, settings: meeting });
    expect(same.ok).toBe(true);
    expect(audits).toEqual([]);
    const next = { ...meeting, zoom: "week" as const, baseline: true };
    const res = await updateScheduleViewAction({ viewId: v.view.id, settings: next });
    expect(res.ok && res.view.settings).toEqual(next);
    expect(audits).toEqual([
      expect.objectContaining({
        action: "update",
        changed_fields: ["settings"],
        before_data: expect.objectContaining({ settings: meeting }),
        after_data: expect.objectContaining({ settings: next }),
      }),
    ]);
  });

  it("refuses duplicate and empty names, and cleans the settings it stores", async () => {
    const p = newProject();
    await saveScheduleViewAction({ projectId: p.id, name: "Lookahead", shared: true, settings: meeting });
    const dup = await saveScheduleViewAction({ projectId: p.id, name: " lookahead ", shared: true, settings: meeting });
    expect(dup).toEqual({ ok: false, error: expect.stringMatching(/already a shared view/) });
    const empty = await saveScheduleViewAction({ projectId: p.id, name: "   ", shared: false, settings: meeting });
    expect(empty).toEqual({ ok: false, error: "Give the view a name." });
    const messy = await saveScheduleViewAction({
      projectId: p.id,
      name: "Messy",
      shared: false,
      settings: { zoom: "day", columns: ["finish", "nope"], script: "<x>" },
    });
    expect(messy.ok && messy.view.settings).toEqual({ ...defaultViewSettings(), zoom: "day", columns: ["finish"] });
    expect(await saveScheduleViewAction({ projectId: "no-such", name: "x", shared: false, settings: {} })).toEqual({
      ok: false,
      error: "Project not found.",
    });
  });
});
