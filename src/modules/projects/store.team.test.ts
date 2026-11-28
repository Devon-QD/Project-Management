import { describe, expect, it } from "vitest";

import { addMention, listMentionsForUser } from "@/modules/mentions/store";
import {
  listNotifications,
  pushNotification,
} from "@/modules/notifications/store";
import {
  addProjectMember,
  createProjectFromWizard,
  listProjectMembers,
  removeProjectMember,
} from "@/modules/projects/store";
import { memberRemovalBlock } from "@/modules/projects/team-roles";

const ORG = "00000000-0000-4000-8000-000000000001";

function project() {
  return createProjectFromWizard({
    org_id: ORG,
    name: `Team ${crypto.randomUUID().slice(0, 8)}`,
    creator: { id: "pm-user", name: "Pat Manager" },
  }).project;
}

describe("removeProjectMember", () => {
  it("refuses the last remaining PM", () => {
    const p = project();
    const members = listProjectMembers(p.id);
    expect(members).toHaveLength(1);
    const pm = members[0]!;
    expect(memberRemovalBlock(pm, members)).toBe("last_pm");
    const result = removeProjectMember(p.id, pm.id);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("last_pm");
    expect(listProjectMembers(p.id)).toHaveLength(1);
  });

  it("removes a non-PM and keeps the last PM", () => {
    const p = project();
    const extra = addProjectMember({
      project_id: p.id,
      user_id: "site-user",
      user_name: "Sara Site",
      project_role: "member",
    });
    expect(listProjectMembers(p.id)).toHaveLength(2);
    const result = removeProjectMember(p.id, extra.id);
    expect(result.ok).toBe(true);
    const left = listProjectMembers(p.id);
    expect(left).toHaveLength(1);
    expect(left[0]?.project_role).toBe("pm");
  });

  it("allows removing a PM when another PM remains", () => {
    const p = project();
    const second = addProjectMember({
      project_id: p.id,
      user_id: "pm-two",
      user_name: "Second PM",
      project_role: "pm",
    });
    const first = listProjectMembers(p.id).find((m) => m.user_id === "pm-user")!;
    const result = removeProjectMember(p.id, first.id);
    expect(result.ok).toBe(true);
    const left = listProjectMembers(p.id);
    expect(left.map((m) => m.id)).toEqual([second.id]);
  });

  it("clears that member's project notifications and mentions only", () => {
    const p = project();
    const extra = addProjectMember({
      project_id: p.id,
      user_id: "notify-user",
      user_name: "Notify Me",
      project_role: "viewer",
    });
    const otherProject = project();
    pushNotification({
      org_id: ORG,
      user_id: extra.user_id,
      title: "Team ping",
      body: "body",
      event_key: "task.updated",
      project_id: p.id,
      entity_type: "project",
      entity_id: p.id,
      channels: ["in_app"],
    });
    const keep = pushNotification({
      org_id: ORG,
      user_id: extra.user_id,
      title: "Other project",
      body: "body",
      event_key: "task.updated",
      project_id: otherProject.id,
      entity_type: "project",
      entity_id: otherProject.id,
      channels: ["in_app"],
    });
    const teammateKeep = pushNotification({
      org_id: ORG,
      user_id: "pm-user",
      title: "Still on team",
      body: "body",
      event_key: "task.updated",
      project_id: p.id,
      entity_type: "project",
      entity_id: p.id,
      channels: ["in_app"],
    });
    addMention({
      org_id: ORG,
      source_type: "task_comment",
      source_id: crypto.randomUUID(),
      parent_type: "task",
      parent_id: crypto.randomUUID(),
      project_id: p.id,
      mentioned_user_id: extra.user_id,
      author_id: "pm-user",
      source_label: "Doors",
      snippet: "@Notify",
      href: `/projects/${p.id}/tasks`,
    });

    expect(removeProjectMember(p.id, extra.id).ok).toBe(true);
    expect(listNotifications(extra.user_id).map((n) => n.id)).toEqual([keep.id]);
    expect(listNotifications("pm-user").map((n) => n.id)).toContain(
      teammateKeep.id
    );
    expect(listMentionsForUser(extra.user_id)).toEqual([]);
  });
});
