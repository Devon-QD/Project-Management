export type CpmTask = {
  id: string;
  duration_days: number;
  depends_on: string[];
};

export type CpmResult = {
  id: string;
  es: number;
  ef: number;
  ls: number;
  lf: number;
  slack: number;
  critical: boolean;
};

/**
 * Classic forward/backward pass CPM on day offsets (0-based).
 * Duration in whole days; finish = start + duration (exclusive end).
 */
export function computeCpm(tasks: CpmTask[]): CpmResult[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const es = new Map<string, number>();
  const ef = new Map<string, number>();

  // Kahn-ish forward: process when preds done
  const remaining = new Set(tasks.map((t) => t.id));
  let guard = 0;
  while (remaining.size && guard++ < tasks.length * 3) {
    for (const id of [...remaining]) {
      const t = byId.get(id)!;
      const preds = t.depends_on.filter((d) => byId.has(d));
      if (preds.some((p) => !ef.has(p))) continue;
      const start = preds.length ? Math.max(...preds.map((p) => ef.get(p)!)) : 0;
      es.set(id, start);
      ef.set(id, start + Math.max(1, t.duration_days));
      remaining.delete(id);
    }
  }

  const projectEnd = Math.max(0, ...[...ef.values()]);
  const lf = new Map<string, number>();
  const ls = new Map<string, number>();

  // successors map
  const successors = new Map<string, string[]>();
  for (const t of tasks) {
    for (const d of t.depends_on) {
      const list = successors.get(d) ?? [];
      list.push(t.id);
      successors.set(d, list);
    }
  }

  const remainingB = new Set(tasks.map((t) => t.id));
  guard = 0;
  while (remainingB.size && guard++ < tasks.length * 3) {
    for (const id of [...remainingB]) {
      const succs = successors.get(id) ?? [];
      if (succs.some((s) => !ls.has(s))) continue;
      const finish = succs.length
        ? Math.min(...succs.map((s) => ls.get(s)!))
        : projectEnd;
      lf.set(id, finish);
      ls.set(id, finish - Math.max(1, byId.get(id)!.duration_days));
      remainingB.delete(id);
    }
  }

  return tasks.map((t) => {
    const earlyS = es.get(t.id) ?? 0;
    const earlyF = ef.get(t.id) ?? earlyS + 1;
    const lateS = ls.get(t.id) ?? earlyS;
    const lateF = lf.get(t.id) ?? earlyF;
    const slack = lateS - earlyS;
    return {
      id: t.id,
      es: earlyS,
      ef: earlyF,
      ls: lateS,
      lf: lateF,
      slack,
      critical: slack === 0,
    };
  });
}

export function durationDays(start: string | null, end: string | null) {
  if (!start || !end) return 1;
  const a = new Date(start).getTime();
  const b = new Date(end).getTime();
  return Math.max(1, Math.round((b - a) / 86_400_000));
}

export function addDaysIso(start: string, days: number) {
  const d = new Date(start);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
