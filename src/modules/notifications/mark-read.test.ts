import { describe, expect, it } from "vitest";

import { persistGlobal } from "@/lib/persistence/state";
import {
  markRead,
  pushNotification,
  unreadCount,
} from "@/modules/notifications/store";
import { createProjectFromWizard } from "@/modules/projects/store";

const ORG = "org-mark-read";

describe("markRead", () => {
  it("persists read_at so a click does not stay unread on other workers", () => {
    const project = createProjectFromWizard({
      org_id: ORG,
      name: "Mark read",
      creator: { id: "pm", name: "Pat" },
    }).project;
    const userId = crypto.randomUUID();
    const row = pushNotification({
      org_id: ORG,
      user_id: userId,
      title: "Mentioned you",
      body: "body",
      event_key: "mention.created",
      project_id: project.id,
      entity_type: "project",
      entity_id: project.id,
      href: `/projects/${project.id}/team`,
      channels: ["in_app", "toast"],
    });
    expect(unreadCount(userId)).toBe(1);
    persistGlobal().touched.delete("notifications");
    const marked = markRead(row.id, userId);
    expect(marked?.read_at).toBeTruthy();
    expect(unreadCount(userId)).toBe(0);
    expect(persistGlobal().touched.has("notifications")).toBe(true);
    expect(markRead(row.id, userId)?.read_at).toBe(marked?.read_at);
  });
});
