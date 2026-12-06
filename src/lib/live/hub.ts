import type { ImportProgressPush } from "@/lib/live/import-types";
import type { PresencePush } from "@/lib/live/presence-types";
import type { TalkPush } from "@/lib/live/talk-types";
import type { LiveEvent } from "@/lib/live/types";

type SseClient = {
  enqueue: (chunk: string) => void;
  close: () => void;
  /** Per-connection filter (org + project ACL). Omitted = receive all. */
  accepts?: (event: LiveEvent) => boolean;
  /**
   * Project presence for this connection (1.13.0): the SSE chunk to send,
   * or null to skip (another org, a project they cannot open). Omitted =
   * the connection gets no presence.
   */
  presence?: (push: PresencePush) => string | null;
  /**
   * Task conversations (1.20.0): the SSE chunk for this connection, or null
   * when it is not for them. Omitted = the connection gets no talk pushes.
   */
  talk?: (push: TalkPush) => string | null;
  /**
   * Schedule import progress (1.27.0): the SSE chunk for this connection,
   * or null when the job is not theirs.
   */
  importJob?: (push: ImportProgressPush) => string | null;
};

const globalRef = globalThis as typeof globalThis & {
  __pmTuLiveSse?: Set<SseClient>;
  __pmTuLocalLiveSeqs?: Set<number>;
};

function subscribers() {
  if (!globalRef.__pmTuLiveSse) globalRef.__pmTuLiveSse = new Set();
  return globalRef.__pmTuLiveSse;
}

export function subscribeLiveSse(client: SseClient) {
  const set = subscribers();
  set.add(client);
  return () => {
    set.delete(client);
  };
}

function localSeqs() {
  if (!globalRef.__pmTuLocalLiveSeqs) globalRef.__pmTuLocalLiveSeqs = new Set();
  return globalRef.__pmTuLocalLiveSeqs;
}

/** Publisher already fanned out this seq — LISTEN echo must not reload again. */
export function markLocalLiveSeq(seq: number) {
  localSeqs().add(seq);
}

export function consumeLocalLiveSeq(seq: number) {
  return localSeqs().delete(seq);
}

export function fanoutLiveEvent(event: LiveEvent) {
  const payload = `event: change\ndata: ${JSON.stringify(event)}\n\n`;
  for (const client of [...subscribers()]) {
    try {
      if (client.accepts && !client.accepts(event)) continue;
      client.enqueue(payload);
    } catch {
      client.close();
      subscribers().delete(client);
    }
  }
}

/** Who is on a project changed: tell this worker's open streams. */
export function fanoutPresence(push: PresencePush) {
  for (const client of [...subscribers()]) {
    if (!client.presence) continue;
    try {
      const chunk = client.presence(push);
      if (chunk) client.enqueue(chunk);
    } catch {
      client.close();
      subscribers().delete(client);
    }
  }
}

/** A comment, request or notification was saved: tell this worker's streams. */
export function fanoutTalk(push: TalkPush) {
  for (const client of [...subscribers()]) {
    if (!client.talk) continue;
    try {
      const chunk = client.talk(push);
      if (chunk) client.enqueue(chunk);
    } catch {
      client.close();
      subscribers().delete(client);
    }
  }
}

/** An import job moved on: tell this worker's streams (owner only). */
export function fanoutImport(push: ImportProgressPush) {
  for (const client of [...subscribers()]) {
    if (!client.importJob) continue;
    try {
      const chunk = client.importJob(push);
      if (chunk) client.enqueue(chunk);
    } catch {
      client.close();
      subscribers().delete(client);
    }
  }
}
