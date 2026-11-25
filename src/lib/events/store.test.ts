import { describe, expect, it, beforeEach } from "vitest";

import {
  _resetDomainEventsForTests,
  emitDomainEvent,
  listUnprocessed,
  markProcessed,
} from "@/lib/events/store";

describe("domain events outbox", () => {
  beforeEach(() => _resetDomainEventsForTests());

  it("queues unprocessed events", () => {
    emitDomainEvent({
      org_id: "org1",
      event_key: "task.updated",
      entity_type: "task",
      entity_id: "t1",
      payload: { status: "in_progress" },
    });
    expect(listUnprocessed()).toHaveLength(1);
  });

  it("marks processed", () => {
    const row = emitDomainEvent({
      org_id: "org1",
      event_key: "user.logout",
      entity_type: "session",
    });
    markProcessed(row.id);
    expect(listUnprocessed()).toHaveLength(0);
  });
});
