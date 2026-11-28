import "server-only";

import { emitDomainEvent } from "@/lib/events/store";
import { enqueueAudit, isPersistenceActive } from "@/lib/persistence/state";
import { inngest } from "@/inngest/client";
import type { SessionPayload } from "@/lib/auth/session";

export async function emitEvent(input: {
  session?: SessionPayload | null;
  org_id: string;
  event_key: string;
  entity_type: string;
  entity_id?: string | null;
  project_id?: string | null;
  payload?: Record<string, unknown>;
}) {
  const row = emitDomainEvent({
    org_id: input.org_id,
    event_key: input.event_key,
    entity_type: input.entity_type,
    entity_id: input.entity_id,
    project_id: input.project_id,
    actor_id: input.session?.sub ?? null,
    payload: {
      ...input.payload,
      actor_email: input.session?.email ?? null,
      actor_name: input.session?.full_name ?? null,
    },
  });

  if (isPersistenceActive()) {
    enqueueAudit({
      occurred_at: row.occurred_at,
      org_id: row.org_id,
      actor_id: input.session?.sub ?? null,
      actor_name: input.session?.full_name ?? null,
      actor_email: input.session?.email ?? null,
      actor_role: input.session?.role_name ?? null,
      action: row.event_key,
      source: "event",
      event_key: row.event_key,
      entity_type: row.entity_type,
      entity_id: row.entity_id,
      entity_label: null,
      project_id: row.project_id,
      before_data: null,
      after_data: input.payload ?? null,
      changed_fields: [],
      ip: null,
      user_agent: null,
      session_id: input.session?.sid ?? null,
      request_id: null,
      metadata: { domain_event_id: row.id },
    });
  }

  // Fire-and-forget Inngest wake-up (no-op if keys missing locally)
  try {
    await inngest.send({
      name: "domain/event.emitted",
      data: {
        id: row.id,
        event_key: row.event_key,
        org_id: row.org_id,
      },
    });
  } catch {
    // Local/dev without Inngest keys — outbox still holds the event
  }

  return row;
}
