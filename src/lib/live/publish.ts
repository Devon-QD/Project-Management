import { getDb, type Queryable } from "@/lib/persistence/db";
import { fanoutLiveEvent, markLocalLiveSeq } from "@/lib/live/hub";
import {
  coalesceLiveDrafts,
  LIVE_MAX_EVENTS_PER_SEC,
  LIVE_PUBLISH_COALESCE_MS,
  type LiveDraft,
} from "@/lib/live/coalesce";
import {
  LIVE_CHANNEL,
  PANE_ONLY_TOPICS,
  orgIdFromRow,
  parseLiveEvent,
  projectIdFromRow,
  topicFromCollection,
  type LiveEvent,
  type LiveTopic,
} from "@/lib/live/types";

const PRUNE_AFTER = 2000;

type PublishOp = {
  kind: string;
  spec: {
    key: string;
    entityType: string;
    projectField?: string;
  };
  id: string;
  row?: Record<string, unknown> | null;
  before?: Record<string, unknown> | null;
};

function eventsFromOps(
  ops: PublishOp[],
  actorId: string | null
): LiveDraft[] {
  const drafts: LiveDraft[] = [];
  for (const op of ops) {
    const topic = topicFromCollection(op.spec.key);
    if (!topic) continue;
    const row = op.row ?? op.before ?? null;
    const projectId = projectIdFromRow(row, op.spec.projectField);
    const orgId = orgIdFromRow(row);
    drafts.push({
      orgId,
      projectId,
      topic,
      entityType: op.spec.entityType,
      entityId: op.id,
      actorId,
    });
    // Pane-only topics (meeting notes) are not My Work: a my-work copy would
    // refresh every page on the project on each autosave.
    if (projectId && !PANE_ONLY_TOPICS.includes(topic)) {
      drafts.push({
        orgId,
        projectId,
        topic: "my-work",
        entityType: op.spec.entityType,
        entityId: op.id,
        actorId,
      });
    }
  }
  return coalesceLiveDrafts(drafts);
}

const LIVE_PUBLISH_LOCK = 74628311;

async function insertCapped(
  q: Queryable,
  drafts: LiveDraft[],
  notify: boolean
): Promise<LiveEvent[]> {
  const values: unknown[] = [];
  const placeholders = drafts.map((draft, i) => {
    const o = i * 6;
    values.push(
      draft.orgId,
      draft.projectId,
      draft.topic,
      draft.entityType,
      draft.entityId,
      draft.actorId
    );
    return `($${o + 1}, $${o + 2}, $${o + 3}, $${o + 4}, $${o + 5}, $${o + 6})`;
  });
  const inserted = await q.query<{
    seq: number;
    org_id: string | null;
    project_id: string | null;
    topic: string;
    entity_type: string;
    entity_id: string | null;
    actor_id: string | null;
  }>(
    `INSERT INTO live_events (org_id, project_id, topic, entity_type, entity_id, actor_id)
     SELECT v.org_id, v.project_id, v.topic, v.entity_type, v.entity_id, v.actor_id
     FROM (VALUES ${placeholders.join(", ")}) AS v(org_id, project_id, topic, entity_type, entity_id, actor_id)
     WHERE NOT EXISTS (
       SELECT 1 FROM live_events e
       WHERE e.topic = v.topic
         AND e.project_id IS NOT DISTINCT FROM v.project_id
         AND e.occurred_at > now() - interval '${LIVE_PUBLISH_COALESCE_MS} milliseconds'
     )
     AND (SELECT COUNT(*) FROM live_events WHERE occurred_at > now() - interval '1 second') < ${LIVE_MAX_EVENTS_PER_SEC}
     RETURNING seq, org_id, project_id, topic, entity_type, entity_id, actor_id`,
    values
  );
  const events: LiveEvent[] = [];
  for (const row of inserted.rows) {
    const event = parseLiveEvent({
      seq: row.seq,
      orgId: row.org_id,
      projectId: row.project_id,
      topic: row.topic,
      entityType: row.entity_type,
      entityId: row.entity_id,
      actorId: row.actor_id,
    });
    if (!event) continue;
    events.push(event);
  }
  if (notify) {
    for (const event of events) {
      try {
        await q.query(`SELECT pg_notify($1, $2)`, [
          LIVE_CHANNEL,
          JSON.stringify(event),
        ]);
      } catch (err) {
        console.warn("[live] NOTIFY failed:", (err as Error).message);
      }
    }
  }
  try {
    await q.query(
      `DELETE FROM live_events WHERE seq < (SELECT COALESCE(MAX(seq), 0) FROM live_events) - $1`,
      [PRUNE_AFTER]
    );
  } catch {
    // prune is best-effort
  }
  return events;
}

async function insertAndNotify(drafts: LiveDraft[]): Promise<LiveEvent[]> {
  if (!drafts.length) return [];
  const db = await getDb();
  if (db.kind === "pg") {
    return db.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock($1)", [LIVE_PUBLISH_LOCK]);
      return insertCapped(tx, drafts, true);
    });
  }
  return insertCapped(db, drafts, false);
}

export async function publishLiveFromOps(
  ops: PublishOp[],
  actorId: string | null
) {
  const drafts = eventsFromOps(ops, actorId);
  if (!drafts.length) return;
  const events = await insertAndNotify(drafts);
  for (const event of events) {
    markLocalLiveSeq(event.seq);
    fanoutLiveEvent(event);
  }
}

export async function listLiveEventsSince(input: {
  since: number;
  projectId?: string | null;
  topics?: LiveTopic[];
}): Promise<{ seq: number; events: LiveEvent[] }> {
  const db = await getDb();
  const since = Number.isFinite(input.since) ? Math.max(0, input.since) : 0;
  const params: unknown[] = [since];
  let sql =
    "SELECT seq, org_id, project_id, topic, entity_type, entity_id, actor_id FROM live_events WHERE seq > $1";
  if (input.projectId) {
    params.push(input.projectId);
    sql += ` AND (project_id = $${params.length} OR project_id IS NULL OR topic = 'my-work')`;
  }
  sql += " ORDER BY seq ASC LIMIT 200";
  const res = await db.query<{
    seq: number;
    org_id: string | null;
    project_id: string | null;
    topic: string;
    entity_type: string;
    entity_id: string | null;
    actor_id: string | null;
  }>(sql, params);
  const events = res.rows
    .map((row) =>
      parseLiveEvent({
        seq: row.seq,
        orgId: row.org_id,
        projectId: row.project_id,
        topic: row.topic,
        entityType: row.entity_type,
        entityId: row.entity_id,
        actorId: row.actor_id,
      })
    )
    .filter((e): e is LiveEvent => Boolean(e));
  const filtered = input.topics?.length
    ? events.filter((e) => input.topics!.includes(e.topic))
    : events;
  const maxSeq = filtered.reduce((m, e) => Math.max(m, e.seq), since);
  return { seq: maxSeq, events: filtered };
}

export async function latestLiveSeq() {
  const db = await getDb();
  const res = await db.query<{ seq: number | null }>(
    "SELECT MAX(seq) AS seq FROM live_events"
  );
  return Number(res.rows[0]?.seq) || 0;
}

export { eventsFromOps };
