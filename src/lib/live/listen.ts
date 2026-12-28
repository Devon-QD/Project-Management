import { getDb } from "@/lib/persistence/db";
import { reloadSqlCollections } from "@/lib/persistence/sync";
import {
  consumeLocalLiveSeq,
  fanoutImport,
  fanoutLiveEvent,
  fanoutPresence,
} from "@/lib/live/hub";
import { IMPORT_CHANNEL, parseImportPush } from "@/lib/live/import-types";
import { PRESENCE_CHANNEL, parsePresencePush } from "@/lib/live/presence-types";
import { receiveTalkPayload } from "@/lib/live/talk";
import { TALK_CHANNEL } from "@/lib/live/talk-types";
import {
  keysForLiveEvents,
  latestLiveEventPerTopic,
  LIVE_LISTEN_DEBOUNCE_MS,
} from "@/lib/live/coalesce";
import {
  LIVE_CHANNEL,
  parseLiveEvent,
  type LiveEvent,
} from "@/lib/live/types";

const globalRef = globalThis as typeof globalThis & {
  __pmTuLiveListen?: {
    stop?: () => Promise<void>;
    listening: boolean;
    lastSeq: number;
    lastError: string | null;
    pending: LiveEvent[];
    timer: ReturnType<typeof setTimeout> | null;
    flushing: boolean;
  };
};

function state() {
  if (!globalRef.__pmTuLiveListen) {
    globalRef.__pmTuLiveListen = {
      listening: false,
      lastSeq: 0,
      lastError: null,
      pending: [],
      timer: null,
      flushing: false,
    };
  }
  return globalRef.__pmTuLiveListen;
}

export function liveListenHealth() {
  const st = state();
  return {
    listening: st.listening,
    last_seq: st.lastSeq,
    last_error: st.lastError,
  };
}

function queueLiveEvent(event: LiveEvent) {
  const st = state();
  if (consumeLocalLiveSeq(event.seq)) {
    st.lastSeq = Math.max(st.lastSeq, event.seq);
    return;
  }
  st.pending.push(event);
  if (st.flushing || st.timer) return;
  st.timer = setTimeout(() => void flushPending(), LIVE_LISTEN_DEBOUNCE_MS);
  st.timer.unref?.();
}

async function flushPending() {
  const st = state();
  st.timer = null;
  const batch = st.pending;
  st.pending = [];
  if (!batch.length) return;
  st.flushing = true;
  st.lastSeq = batch.reduce((m, e) => Math.max(m, e.seq), st.lastSeq);
  // Also for events numbered below the last one: two workers' events can
  // arrive out of order, and the browser asks this worker next (1.57.1).
  // Without changes it is one small query.
  try {
    await reloadSqlCollections(keysForLiveEvents(batch), {
      force: true,
      listen: true,
    });
  } catch (err) {
    st.lastError = (err as Error).message;
    console.warn("[live] reload after NOTIFY failed:", st.lastError);
  }
  for (const event of latestLiveEventPerTopic(batch)) {
    fanoutLiveEvent(event);
  }
  st.flushing = false;
  if (st.pending.length) {
    st.timer = setTimeout(() => void flushPending(), LIVE_LISTEN_DEBOUNCE_MS);
    st.timer.unref?.();
  }
}

export async function startLiveListener() {
  const st = state();
  if (st.stop) return;
  const db = await getDb();
  if (db.kind !== "pg") {
    st.listening = false;
    st.lastError = null;
    return;
  }
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    st.listening = false;
    st.lastError = "DATABASE_URL missing";
    return;
  }

  let closed = false;
  let client: { query: (sql: string) => Promise<unknown>; end: () => Promise<void> } | null =
    null;
  let reconnect: ReturnType<typeof setTimeout> | null = null;

  const connect = async () => {
    if (closed) return;
    try {
      const pg = await import("pg");
      const Client = pg.default?.Client ?? pg.Client;
      const next = new Client({ connectionString: url });
      next.on("notification", (msg) => {
        if (!msg.payload) return;
        if (
          msg.channel !== LIVE_CHANNEL &&
          msg.channel !== PRESENCE_CHANNEL &&
          msg.channel !== TALK_CHANNEL &&
          msg.channel !== IMPORT_CHANNEL
        ) {
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(msg.payload);
        } catch {
          return;
        }
        if (msg.channel === IMPORT_CHANNEL) {
          // Import job progress (1.27.0): straight to the owner's streams.
          const push = parseImportPush(parsed);
          if (push) fanoutImport(push);
          return;
        }
        if (msg.channel === TALK_CHANNEL) {
          // Task conversations (1.20.0): the rows are committed; no reload
          // here (the browser's refetch checks Postgres), no debounce.
          receiveTalkPayload(parsed);
          return;
        }
        if (msg.channel === PRESENCE_CHANNEL) {
          // Who is on a project: no data to reload, straight to the streams.
          const push = parsePresencePush(parsed);
          if (push) fanoutPresence(push);
          return;
        }
        const event = parseLiveEvent(parsed);
        if (event) queueLiveEvent(event);
      });
      next.on("error", (err) => {
        st.listening = false;
        st.lastError = err.message;
        console.warn("[live] LISTEN client error:", err.message);
      });
      next.on("end", () => {
        st.listening = false;
        if (!closed) {
          reconnect = setTimeout(() => void connect(), 1500);
          reconnect.unref?.();
        }
      });
      await next.connect();
      await next.query(`LISTEN ${LIVE_CHANNEL}`);
      await next.query(`LISTEN ${PRESENCE_CHANNEL}`);
      await next.query(`LISTEN ${TALK_CHANNEL}`);
      await next.query(`LISTEN ${IMPORT_CHANNEL}`);
      client = next;
      st.listening = true;
      st.lastError = null;
    } catch (err) {
      st.listening = false;
      st.lastError = (err as Error).message;
      console.warn("[live] LISTEN connect failed:", st.lastError);
      if (!closed) {
        reconnect = setTimeout(() => void connect(), 2500);
        reconnect.unref?.();
      }
    }
  };

  st.stop = async () => {
    closed = true;
    if (reconnect) clearTimeout(reconnect);
    if (st.timer) {
      clearTimeout(st.timer);
      st.timer = null;
    }
    st.listening = false;
    try {
      await client?.end();
    } catch {
      // shutting down
    }
    client = null;
  };
  await connect();
}

export async function stopLiveListener() {
  const st = state();
  await st.stop?.();
  st.stop = undefined;
}
