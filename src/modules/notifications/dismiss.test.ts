import { describe, expect, it } from "vitest";

import { addInRecordAlert, listAlertsFor } from "@/modules/announcements/store";
import { createPunch, getPunch, softDelete } from "@/modules/field-control/store";
import {
  dismissLinkedNotices,
  dismissMemberNotices,
  sweepOrphanNotices,
} from "@/modules/notifications/dismiss";
import "@/modules/notifications/targets";
import {
  listAllNotificationsRaw,
  listNotifications,
  pushNotification,
  unreadCount,
} from "@/modules/notifications/store";
import {
  createProjectFromWizard,
  getProject,
  softDeleteProject,
} from "@/modules/projects/store";
import {
  addComment,
  createTask,
  deleteTask,
  getTask,
} from "@/modules/tasks/store";

const ORG = "org-1";

function note(input: {
  user_id: string;
  entity_type: string | null;
  entity_id: string | null;
  project_id?: string | null;
  title?: string;
}) {
  return pushNotification({
    org_id: ORG,
    user_id: input.user_id,
    title: input.title ?? "Notice",
    body: "body",
    event_key: "test.notice",
    project_id: input.project_id ?? null,
    entity_type: input.entity_type,
    entity_id: input.entity_id,
    channels: ["in_app"],
  });
}

function newProject() {
  return createProjectFromWizard({
    org_id: ORG,
    name: `Ghost notice ${crypto.randomUUID().slice(0, 8)}`,
    creator: { id: "user-1", name: "Pat Manager" },
  }).project;
}

describe("dismissLinkedNotices", () => {
  it("drops task notifications when the task is deleted", () => {
    const project = newProject();
    const userId = crypto.randomUUID();
    const task = createTask({
      org_id: ORG,
      project_id: project.id,
      title: "Doors",
    });
    const other = createTask({
      org_id: ORG,
      project_id: project.id,
      title: "Windows",
    });
    const kept = note({
      user_id: userId,
      entity_type: "task",
      entity_id: other.id,
      project_id: project.id,
      title: "Other task",
    });
    note({
      user_id: userId,
      entity_type: "task",
      entity_id: task.id,
      project_id: project.id,
      title: `Task updated: ${task.title}`,
    });
    expect(listNotifications(userId).map((n) => n.title)).toContain(
      `Task updated: ${task.title}`
    );

    const result = deleteTask(task.id);
    expect(result.ok).toBe(true);
    expect(getTask(task.id)).toBeNull();
    expect(listNotifications(userId).map((n) => n.id)).toEqual([kept.id]);
    expect(unreadCount(userId)).toBe(1);
  });

  it("drops project-scoped notifications and alerts when the project is deleted", () => {
    const project = newProject();
    const userId = crypto.randomUUID();
    note({
      user_id: userId,
      entity_type: "project",
      entity_id: project.id,
      project_id: project.id,
      title: "Project ping",
    });
    note({
      user_id: userId,
      entity_type: "task",
      entity_id: crypto.randomUUID(),
      project_id: project.id,
      title: "Task on doomed project",
    });
    addInRecordAlert({
      org_id: ORG,
      entity_type: "project",
      entity_id: project.id,
      message: "Project alert",
      severity: "warning",
    });
    expect(listAlertsFor("project", project.id)).toHaveLength(1);

    expect(softDeleteProject(project.id)).not.toBeNull();
    expect(getProject(project.id)).toBeNull();
    expect(listNotifications(userId)).toEqual([]);
    expect(listAlertsFor("project", project.id)).toEqual([]);
  });

  it("drops punch notifications on field soft-delete", () => {
    const project = newProject();
    const userId = crypto.randomUUID();
    const punch = createPunch({
      org_id: ORG,
      project_id: project.id,
      title: "Crack at grid A",
      location: "Level 2",
    });
    note({
      user_id: userId,
      entity_type: "punch",
      entity_id: punch.id,
      project_id: project.id,
      title: "Punch assigned",
    });
    expect(softDelete("punch", punch.id)).not.toBeNull();
    expect(getPunch(punch.id)).toBeNull();
    expect(listNotifications(userId)).toEqual([]);
  });
});

describe("sweepOrphanNotices", () => {
  it("removes stored rows whose target is missing", () => {
    const userId = crypto.randomUUID();
    const ghost = note({
      user_id: userId,
      entity_type: "task",
      entity_id: crypto.randomUUID(),
      project_id: null,
      title: "Ghost task",
    });
    expect(listNotifications(userId)).toEqual([]);
    expect(listAllNotificationsRaw().some((n) => n.id === ghost.id)).toBe(true);

    const swept = sweepOrphanNotices();
    expect(swept.notifications).toBeGreaterThanOrEqual(1);
    expect(listAllNotificationsRaw().some((n) => n.id === ghost.id)).toBe(false);
  });

  it("keeps untargeted notifications (digest / system)", () => {
    const userId = crypto.randomUUID();
    const digest = note({
      user_id: userId,
      entity_type: "task",
      entity_id: null,
      project_id: null,
      title: "Daily task digest",
    });
    sweepOrphanNotices();
    expect(listNotifications(userId).map((n) => n.id)).toContain(digest.id);
  });
});

describe("dismissMemberNotices", () => {
  it("drops only that user's notices on that project", () => {
    const project = newProject();
    const otherProject = newProject();
    const userId = crypto.randomUUID();
    const otherUser = crypto.randomUUID();
    note({
      user_id: userId,
      entity_type: "project",
      entity_id: project.id,
      project_id: project.id,
      title: "Removed member ping",
    });
    const keptMine = note({
      user_id: userId,
      entity_type: "project",
      entity_id: otherProject.id,
      project_id: otherProject.id,
      title: "Other project",
    });
    const keptTheirs = note({
      user_id: otherUser,
      entity_type: "project",
      entity_id: project.id,
      project_id: project.id,
      title: "Teammate ping",
    });
    dismissMemberNotices(userId, project.id);
    expect(listNotifications(userId).map((n) => n.id)).toEqual([keptMine.id]);
    expect(listNotifications(otherUser).map((n) => n.id)).toEqual([
      keptTheirs.id,
    ]);
  });
});

describe("task_comment live check", () => {
  it("keeps a comment notice when the comment exists without a mention row", () => {
    const project = newProject();
    const userId = crypto.randomUUID();
    const task = createTask({
      org_id: ORG,
      project_id: project.id,
      title: "Pour slab",
    });
    const comment = addComment({
      task_id: task.id,
      author_id: "user-1",
      author_name: "Pat",
      body: "Please check",
    });
    const row = note({
      user_id: userId,
      entity_type: "task_comment",
      entity_id: comment.id,
      project_id: project.id,
      title: "Mentioned you",
    });
    expect(listNotifications(userId).map((n) => n.id)).toEqual([row.id]);
  });

  it("does not hide a comment notice when the mention row is missing", () => {
    const project = newProject();
    const userId = crypto.randomUUID();
    const row = note({
      user_id: userId,
      entity_type: "task_comment",
      entity_id: crypto.randomUUID(),
      project_id: project.id,
      title: "Mentioned you",
    });
    expect(listNotifications(userId).map((n) => n.id)).toEqual([row.id]);
  });
});

describe("dismissLinkedNotices direct", () => {
  it("matches entity aliases (punch_item vs punch)", () => {
    const userId = crypto.randomUUID();
    const id = crypto.randomUUID();
    note({
      user_id: userId,
      entity_type: "punch_item",
      entity_id: id,
      title: "Alias punch",
    });
    dismissLinkedNotices({ entityType: "punch", entityId: id });
    expect(listNotifications(userId)).toEqual([]);
  });
});
