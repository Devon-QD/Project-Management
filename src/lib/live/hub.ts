import type { LiveEvent } from "@/lib/live/types";

type SseClient = {
  enqueue: (chunk: string) => void;
  close: () => void;
  /** Per-connection filter (org + project ACL). Omitted = receive all. */
  accepts?: (event: LiveEvent) => boolean;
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
