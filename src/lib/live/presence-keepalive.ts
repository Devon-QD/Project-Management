import "server-only";

import {
  sweepProjectPresence,
  touchPresenceBrowsers,
} from "@/lib/live/presence";

/**
 * Project presence keepalive (1.13.0). A browser's one live stream
 * (live-connection.ts) says which browser it is; while it stays open, this
 * worker marks that browser's project-presence rows as fresh every 15 s,
 * then sweeps rows no stream has touched (closed browsers, crashed tabs) and
 * pushes the new list. One UPDATE and one DELETE per worker per tick, and
 * only while the worker has streams open: no request from the browser.
 */
export const PRESENCE_KEEPALIVE_MS = 15_000;

type Entry = { userId: string; browserId: string; refs: number };

type State = {
  browsers: Map<string, Entry>;
  timer: ReturnType<typeof setInterval> | null;
  lastSweep: number;
  running: boolean;
};

const globalRef = globalThis as typeof globalThis & {
  __pmTuPresenceKeepalive?: State;
};

function state(): State {
  if (!globalRef.__pmTuPresenceKeepalive) {
    globalRef.__pmTuPresenceKeepalive = {
      browsers: new Map(),
      timer: null,
      lastSweep: 0,
      running: false,
    };
  }
  return globalRef.__pmTuPresenceKeepalive;
}

async function tick() {
  const st = state();
  if (st.running) return;
  st.running = true;
  try {
    const pairs = [...st.browsers.values()].map(({ userId, browserId }) => ({
      userId,
      browserId,
    }));
    await touchPresenceBrowsers(pairs);
    await maybeSweepPresence();
  } catch (err) {
    console.warn("[presence] keepalive failed:", (err as Error).message);
  } finally {
    st.running = false;
  }
}

/** Sweep at most once per keepalive period per worker. */
export async function maybeSweepPresence() {
  const st = state();
  const now = Date.now();
  if (now - st.lastSweep < PRESENCE_KEEPALIVE_MS - 1000) return;
  st.lastSweep = now;
  try {
    await sweepProjectPresence();
  } catch (err) {
    console.warn("[presence] sweep failed:", (err as Error).message);
  }
}

/** A stream for this browser opened; returns the matching close. */
export function registerPresenceBrowser(userId: string, browserId: string) {
  const st = state();
  const key = `${userId}\u0000${browserId}`;
  const entry = st.browsers.get(key);
  if (entry) entry.refs += 1;
  else st.browsers.set(key, { userId, browserId, refs: 1 });
  if (!st.timer) {
    st.timer = setInterval(() => void tick(), PRESENCE_KEEPALIVE_MS);
    st.timer.unref?.();
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const e = st.browsers.get(key);
    if (e && --e.refs <= 0) st.browsers.delete(key);
    if (!st.browsers.size && st.timer) {
      clearInterval(st.timer);
      st.timer = null;
    }
  };
}

/** Poll fallback (no stream): the poll itself is the browser's keepalive. */
export async function touchPresenceFromPoll(userId: string, browserId: string) {
  try {
    await touchPresenceBrowsers([{ userId, browserId }]);
    await maybeSweepPresence();
  } catch (err) {
    console.warn("[presence] poll keepalive failed:", (err as Error).message);
  }
}
