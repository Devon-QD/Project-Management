import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const emails = vi.hoisted(() => [] as Record<string, unknown>[]);

vi.mock("@/lib/email/send", () => ({
  queueEmail: async (row: Record<string, unknown>) => {
    emails.push(row);
    return row;
  },
}));

import type { SessionPayload } from "@/lib/auth/session";
import { savePrefs } from "@/modules/notifications/rules";
import { listNotifications, listUnreadForProject } from "@/modules/notifications/store";
import {
  diffTask,
  mergeChanges,
  snapTask,
  type TaskSnap,
} from "@/modules/notifications/task-change-model";
import {
  inQuietHours,
  trackTaskChanges,
} from "@/modules/notifications/task-change-notify";
import { addProjectMember, createProjectFromWizard } from "@/modules/projects/store";
import { createTask, updateTask } from "@/modules/tasks/store";

const ORG = "00000000-0000-4000-8000-000000000001";
const ACTOR = "00000000-0000-4000-8000-000000000102";
const TEAMMATE = "00000000-0000-4000-8000-000000000103";
const OUTSIDER = "00000000-0000-4000-8000-000000000104";

const session = {
  sub: ACTOR,
  email: "pm@pm-tu.local",
  full_name: "Kevin Ramdial",
  org_id: ORG,
  role_name: "Project Manager",
} as SessionPayload;

const base: TaskSnap = {
  id: "t1",
  title: "Pour slab L3",
  project_id: "p1",
  progress: 40,
  status: "in_progress",
  at_risk: false,
  start_date: "2026-12-01",
  end_date: "2026-12-12",
  deleted: false,
};

describe("diffTask", () => {
  it("tells progress, status and date moves", () => {
    expect(diffTask(base, { ...base, progress: 60 })).toEqual([
      { kind: "progress", from: 40, to: 60 },
    ]);
    expect(diffTask(base, { ...base, end_date: "2026-12-16" })).toEqual([
      {
        kind: "dates",
        start_from: "2026-12-01",
        start_to: "2026-12-01",
        end_from: "2026-12-12",
        end_to: "2026-12-16",
      },
    ]);
  });

  it("puts a flag first and folds Blocked into it", () => {
    expect(diffTask(base, { ...base, at_risk: true, progress: 45 })[0]).toEqual({
      kind: "flagged",
      level: "at_risk",
    });
    expect(diffTask(base, { ...base, at_risk: true, status: "blocked" })).toEqual([
      { kind: "flagged", level: "blocked" },
    ]);
    const blocked = { ...base, at_risk: true, status: "blocked" as const };
    expect(diffTask(blocked, { ...base, at_risk: false })).toEqual([{ kind: "back_on_track" }]);
  });

  it("says Completed, not progress to 100%", () => {
    expect(diffTask(base, { ...base, status: "done", progress: 100 })).toEqual([
      { kind: "completed" },
    ]);
  });

  it("ignores titles and other fields", () => {
    expect(diffTask(base, { ...base, title: "Renamed" })).toEqual([]);
  });
});

describe("mergeChanges", () => {
  it("keeps the first from-value", () => {
    expect(
      mergeChanges([{ kind: "progress", from: 10, to: 20 }], [{ kind: "progress", from: 20, to: 30 }])
    ).toEqual([{ kind: "progress", from: 10, to: 30 }]);
  });

  it("drops a notice put back as it was", () => {
    expect(
      mergeChanges([{ kind: "progress", from: 10, to: 20 }], [{ kind: "progress", from: 20, to: 10 }])
    ).toBeNull();
  });
});

describe("inQuietHours", () => {
  it("wraps past midnight", () => {
    const prefs = { quiet_hours_start: "19:00", quiet_hours_end: "06:00" };
    // 23:30 UTC = 19:30 in Port of Spain (UTC-4).
    expect(inQuietHours(prefs, new Date("2026-12-09T23:30:00Z"))).toBe(true);
    expect(inQuietHours(prefs, new Date("2026-12-09T14:00:00Z"))).toBe(false);
    expect(inQuietHours({ quiet_hours_start: null, quiet_hours_end: null })).toBe(false);
  });
});

describe("trackTaskChanges", () => {
  let projectId: string;
  let taskId: string;

  beforeEach(() => {
    emails.length = 0;
    const project = createProjectFromWizard({
      org_id: ORG,
      name: `Change notices ${Math.random()}`,
      creator: { id: ACTOR, name: "Kevin Ramdial" },
    }).project;
    projectId = project.id;
    addProjectMember({
      project_id: projectId,
      user_id: TEAMMATE,
      user_name: "Site Lead",
      project_role: "member",
    });
    // The teammate is not in quiet hours for these tests.
    savePrefs(TEAMMATE, { quiet_hours_start: null, quiet_hours_end: null, email_enabled: true });
    taskId = createTask({
      org_id: ORG,
      project_id: projectId,
      title: "Pour slab L3",
      start_date: "2026-12-01",
      end_date: "2026-12-12",
      actor: { id: ACTOR, name: "Kevin Ramdial" },
    }).id;
  });

  const forTask = (userId: string) =>
    listNotifications(userId, 500).filter((n) => n.entity_id === taskId);

  it("tells team members only, not the actor or people off the team", async () => {
    const t = trackTaskChanges(projectId, [taskId]);
    updateTask(taskId, { progress: 60 });
    await t.notify(session);

    const [note] = forTask(TEAMMATE);
    expect(note).toMatchObject({
      event_key: "task.progress",
      title: "Kevin Ramdial updated progress on Pour slab L3",
      body: "Progress 0% → 60%",
      actor_id: ACTOR,
    });
    expect(forTask(ACTOR)).toHaveLength(0);
    expect(forTask(OUTSIDER)).toHaveLength(0);
    // Progress stays out of email.
    expect(emails).toHaveLength(0);
  });

  it("folds repeat progress edits into one unread notice", async () => {
    for (const pct of [20, 40, 70]) {
      const t = trackTaskChanges(projectId, [taskId]);
      updateTask(taskId, { progress: pct });
      await t.notify(session);
    }
    const notes = forTask(TEAMMATE);
    expect(notes).toHaveLength(1);
    expect(notes[0]?.body).toBe("Progress 0% → 70%");
  });

  it("emails an At risk flag with its note at once", async () => {
    const t = trackTaskChanges(projectId, [taskId]);
    updateTask(taskId, { at_risk: true });
    await t.notify(session, { notes: { [taskId]: "Crane delayed" } });

    const [note] = forTask(TEAMMATE);
    expect(note).toMatchObject({
      event_key: "task.flagged",
      title: "Kevin Ramdial flagged Pour slab L3 At risk",
      body: "At risk: Crane delayed",
    });
    expect(note?.channels).toEqual(expect.arrayContaining(["toast", "email"]));
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ to_email: "site@pm-tu.local" });
    expect(note?.meta).toMatchObject({ emailed: true });
    expect(
      listUnreadForProject(TEAMMATE, projectId).some((n) => n.id === note?.id)
    ).toBe(true);
  });

  it("sends one summary for an import", async () => {
    const t = trackTaskChanges(projectId);
    updateTask(taskId, { progress: 50 });
    await t.notify(session, { source: "update.xml", summary: true });
    const summary = listNotifications(TEAMMATE, 500).find(
      (n) => n.event_key === "task.changes_summary" && n.project_id === projectId
    );
    expect(summary?.title).toMatch(/changed 1 task on .* \(update\.xml\)$/);
    expect(summary?.body).toBe("1 progress");
    expect(forTask(TEAMMATE)).toHaveLength(0);
  });

  it("says nothing when nothing a teammate cares about changed", async () => {
    const t = trackTaskChanges(projectId, [taskId]);
    updateTask(taskId, { title: "Renamed slab" });
    const res = await t.notify(session);
    expect(res.notices).toBe(0);
  });

  it("snapTask trims dates to the day", () => {
    expect(
      snapTask({
        id: "x",
        title: "x",
        project_id: "p",
        status: "todo",
        start_date: "2026-12-01T08:00",
        end_date: null,
      }).start_date
    ).toBe("2026-12-01");
  });
});
