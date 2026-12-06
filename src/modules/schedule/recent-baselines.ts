/**
 * Baselines this window saved that no refresh has brought back yet (1.41).
 *
 * The Gantt replaces its baseline list with each schedule it is given: its
 * own read, the page's server render, the other window's snapshot. One of
 * those that started before Save baseline can arrive after it and put the
 * list back as it was, so the number the new baseline took looked free
 * again (the baselines e2e on 1.38.0 to 1.40.0). Until a schedule includes
 * it, or a minute has passed, a just-saved baseline is laid over each list,
 * taking its number from the older one as the save did.
 */

export const RECENT_BASELINE_MS = 60_000;

export type RecentBaseline<B> = { baseline: B; at: number };

type HasSlot = { id: string; slot?: number | null };

export function withRecentBaselines<B extends HasSlot>(
  list: readonly B[],
  recent: readonly RecentBaseline<B>[],
  now: number
): { list: B[]; recent: RecentBaseline<B>[] } {
  const ids = new Set(list.map((b) => b.id));
  const keep = recent.filter((r) => !ids.has(r.baseline.id) && now - r.at < RECENT_BASELINE_MS);
  let out = [...list];
  for (const { baseline } of keep) {
    const slot = baseline.slot;
    if (slot != null) out = out.map((b) => (b.slot === slot ? { ...b, slot: null } : b));
    out.push(baseline);
  }
  return { list: out, recent: keep };
}
