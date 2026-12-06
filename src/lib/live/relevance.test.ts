import { describe, expect, it } from "vitest";

import { liveEventConcernsGantt, liveEventConcernsPath } from "@/lib/live/relevance";
import type { LiveEvent } from "@/lib/live/types";

const ev = (p: Partial<LiveEvent>): LiveEvent => ({
  seq: 1,
  orgId: "o",
  projectId: null,
  topic: "my-work",
  entityType: "task",
  entityId: "x",
  actorId: "u",
  ...p,
});

describe("live event relevance", () => {
  it("sign-ins refresh only the pages that list sessions", () => {
    const session = ev({ entityType: "user_session" });
    expect(liveEventConcernsPath(session, "/projects/p1/schedule")).toBe(false);
    expect(liveEventConcernsPath(session, "/my-work")).toBe(false);
    expect(liveEventConcernsPath(session, "/account/sessions")).toBe(true);
    expect(liveEventConcernsPath(session, "/admin/users")).toBe(true);
    expect(liveEventConcernsPath(ev({ entityType: "notification" }), "/my-work")).toBe(true);
    expect(liveEventConcernsPath(ev({ entityType: "task" }), "/projects/p1/schedule")).toBe(true);
  });

  it("the Gantt refreshes for its own projects and shared changes", () => {
    const ids = new Set(["p1", "m1"]);
    expect(liveEventConcernsGantt(ev({ projectId: "p1", topic: "schedule" }), ids)).toBe(true);
    expect(liveEventConcernsGantt(ev({ projectId: "m1", topic: "project" }), ids)).toBe(true);
    expect(liveEventConcernsGantt(ev({ projectId: "p2", topic: "schedule" }), ids)).toBe(false);
    // No project: a user renamed, a shared calendar or resource.
    expect(liveEventConcernsGantt(ev({ entityType: "user" }), ids)).toBe(true);
    expect(liveEventConcernsGantt(ev({ topic: "schedule", entityType: "calendar" }), ids)).toBe(true);
    // Unknown payloads refresh, as before.
    expect(liveEventConcernsGantt(undefined, ids)).toBe(true);
  });

  it("the Gantt ignores sign-ins and people's inbox items", () => {
    const ids = new Set(["p1"]);
    for (const entityType of ["user_session", "notification", "mention", "inbox_ack", "in_record_alert"]) {
      expect(liveEventConcernsGantt(ev({ entityType }), ids)).toBe(false);
      expect(liveEventConcernsGantt(ev({ entityType, projectId: "p1" }), ids)).toBe(false);
    }
  });
});
