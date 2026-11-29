import { describe, expect, it } from "vitest";

import {
  existingTaskDeepLink,
  projectOverviewHref,
  resolveNotificationHref,
} from "@/modules/notifications/notification-href";

const PROJECT = "00000000-0000-4000-8000-000000000501";
const TASK = "t-1";
const COMMENT = "c-1";
const overview = `/projects/${PROJECT}`;
const taskHref = `/projects/${PROJECT}/tasks?task=${TASK}&highlight=comment-${COMMENT}`;
const scheduleHref = `/projects/${PROJECT}/schedule?task=${TASK}`;

describe("resolveNotificationHref", () => {
  it("sends member.added and member.removed to project Overview", () => {
    expect(
      resolveNotificationHref({
        event_key: "member.added",
        project_id: PROJECT,
        href: `/projects/${PROJECT}/team`,
      })
    ).toBe(overview);
    expect(
      resolveNotificationHref({
        event_key: "member.removed",
        project_id: PROJECT,
        href: "/projects",
      })
    ).toBe(overview);
    expect(projectOverviewHref(PROJECT)).toBe(overview);
  });

  it("keeps mention.created when the stored href already opens the task", () => {
    expect(
      resolveNotificationHref({
        event_key: "mention.created",
        project_id: PROJECT,
        href: taskHref,
      })
    ).toBe(taskHref);
    expect(
      resolveNotificationHref({
        event_key: "mention.created",
        project_id: PROJECT,
        href: scheduleHref,
      })
    ).toBe(scheduleHref);
    expect(existingTaskDeepLink(taskHref)).toBe(taskHref);
  });

  it("opens the comment parent task instead of Overview", () => {
    expect(
      resolveNotificationHref({
        event_key: "mention.created",
        project_id: PROJECT,
        href: overview,
        entity_type: "task_comment",
        entity_id: COMMENT,
        parent_id: TASK,
      })
    ).toBe(
      `/projects/${PROJECT}/tasks?task=${TASK}&highlight=comment-${COMMENT}`
    );
  });

  it("opens a task mention on the Tasks drawer", () => {
    expect(
      resolveNotificationHref({
        event_key: "mention.created",
        project_id: PROJECT,
        href: null,
        entity_type: "task",
        entity_id: TASK,
      })
    ).toBe(
      `/projects/${PROJECT}/tasks?task=${TASK}&highlight=task-description`
    );
  });

  it("keeps non-task mention sources on their stored href", () => {
    const rfi = `/projects/${PROJECT}/control?tab=rfis&highlight=rfi-r`;
    expect(
      resolveNotificationHref({
        event_key: "mention.created",
        project_id: PROJECT,
        href: rfi,
        entity_type: "rfi",
        entity_id: "r",
      })
    ).toBe(rfi);
  });

  it("opens task.updated on the task drawer when entity is set", () => {
    expect(
      resolveNotificationHref({
        event_key: "task.updated",
        href: null,
        project_id: PROJECT,
        entity_type: "task",
        entity_id: TASK,
      })
    ).toBe(`/projects/${PROJECT}/tasks?task=${TASK}`);
  });

  it("keeps an existing task deep link for task.updated", () => {
    expect(
      resolveNotificationHref({
        event_key: "task.updated",
        href: `/projects/${PROJECT}/tasks?task=${TASK}`,
        project_id: PROJECT,
      })
    ).toBe(`/projects/${PROJECT}/tasks?task=${TASK}`);
  });

  it("opens overdue digests on the stored task entity", () => {
    expect(
      resolveNotificationHref({
        event_key: "task.overdue_digest",
        href: "/my-work?due=attention",
        project_id: PROJECT,
        entity_type: "task",
        entity_id: TASK,
      })
    ).toBe(`/projects/${PROJECT}/tasks?task=${TASK}`);
  });
});
