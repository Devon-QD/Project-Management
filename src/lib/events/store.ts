import { randomUUID } from "node:crypto";
import { persistentArray, touch } from "@/lib/persistence/state";

export type DomainEvent = {
  id: string;
  org_id: string;
  occurred_at: string;
  event_key: string;
  entity_type: string;
  entity_id: string | null;
  project_id: string | null;
  actor_id: string | null;
  payload: Record<string, unknown>;
  processed_at: string | null;
  attempts: number;
  last_error: string | null;
};

const events: DomainEvent[] = persistentArray<DomainEvent>("domain_events", () => []);

export function emitDomainEvent(input: {
  org_id: string;
  event_key: string;
  entity_type: string;
  entity_id?: string | null;
  project_id?: string | null;
  actor_id?: string | null;
  payload?: Record<string, unknown>;
}): DomainEvent {
  const row: DomainEvent = {
    id: randomUUID(),
    org_id: input.org_id,
    occurred_at: new Date().toISOString(),
    event_key: input.event_key,
    entity_type: input.entity_type,
    entity_id: input.entity_id ?? null,
    project_id: input.project_id ?? null,
    actor_id: input.actor_id ?? null,
    payload: input.payload ?? {},
    processed_at: null,
    attempts: 0,
    last_error: null,
  };
  events.push(row);
  touch("domain_events");
  return row;
}

export function listUnprocessed(limit = 50): DomainEvent[] {
  return events.filter((e) => !e.processed_at).slice(0, limit);
}

export function markProcessed(id: string) {
  const row = events.find((e) => e.id === id);
  if (row) {
    row.processed_at = new Date().toISOString();
    row.attempts += 1;
    touch("domain_events");
  }
}

export function markFailed(id: string, error: string) {
  const row = events.find((e) => e.id === id);
  if (row) {
    row.attempts += 1;
    row.last_error = error;
    touch("domain_events");
  }
}

export function listDomainEvents(orgId: string, limit = 100) {
  return events
    .filter((e) => e.org_id === orgId)
    .slice(-limit)
    .reverse();
}

/** Test helper */
export function _resetDomainEventsForTests() {
  events.length = 0;
}
