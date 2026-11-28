type SseClient = {
  enqueue: (chunk: string) => void;
  close: () => void;
};

const globalRef = globalThis as typeof globalThis & {
  __pmTuNotificationSse?: Map<string, Set<SseClient>>;
};

function subscribers() {
  if (!globalRef.__pmTuNotificationSse) {
    globalRef.__pmTuNotificationSse = new Map();
  }
  return globalRef.__pmTuNotificationSse;
}

export function subscribeNotificationSse(userId: string, client: SseClient) {
  let set = subscribers().get(userId);
  if (!set) {
    set = new Set();
    subscribers().set(userId, set);
  }
  set.add(client);
  return () => {
    set!.delete(client);
    if (set!.size === 0) subscribers().delete(userId);
  };
}

/** Nudge open bell SSE connections to refetch in-app feed (mentions keep toast channel). */
export function notifyNotificationStream(userId: string) {
  const set = subscribers().get(userId);
  if (!set?.size) return;
  const payload = "event: refresh\ndata: {}\n\n";
  for (const client of [...set]) {
    try {
      client.enqueue(payload);
    } catch {
      client.close();
      set.delete(client);
    }
  }
}