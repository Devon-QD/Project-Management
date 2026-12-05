/** Calendar quarters for roadmap / Gantt (UTC date-only, America/Port_of_Spain display elsewhere). */

export type QuarterId = `${number}-Q${1 | 2 | 3 | 4}`;

export type QuarterSpan = {
  id: QuarterId;
  label: string;
  /** Inclusive YYYY-MM-DD. */
  start: string;
  /** Inclusive YYYY-MM-DD. */
  end: string;
  year: number;
  quarter: 1 | 2 | 3 | 4;
};

const Q_START_MONTH: Record<1 | 2 | 3 | 4, number> = {
  1: 0,
  2: 3,
  3: 6,
  4: 9,
};

export function parseQuarterId(raw: string | null | undefined): QuarterId | null {
  if (!raw) return null;
  const m = /^(\d{4})-Q([1-4])$/.exec(raw.trim());
  if (!m) return null;
  return `${Number(m[1])}-Q${Number(m[2]) as 1 | 2 | 3 | 4}` as QuarterId;
}

export function quarterId(year: number, q: 1 | 2 | 3 | 4): QuarterId {
  return `${year}-Q${q}` as QuarterId;
}

export function quarterFromIso(iso: string): QuarterSpan {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const q = (Math.floor(month / 3) + 1) as 1 | 2 | 3 | 4;
  return quarterSpan(year, q);
}

export function quarterSpan(year: number, q: 1 | 2 | 3 | 4): QuarterSpan {
  const startMonth = Q_START_MONTH[q];
  const start = `${year}-${String(startMonth + 1).padStart(2, "0")}-01`;
  const endMonth = startMonth + 2;
  const endDay = new Date(Date.UTC(year, endMonth + 1, 0)).getUTCDate();
  const end = `${year}-${String(endMonth + 1).padStart(2, "0")}-${String(endDay).padStart(2, "0")}`;
  return {
    id: quarterId(year, q),
    label: `Q${q} ${year}`,
    start,
    end,
    year,
    quarter: q,
  };
}

export function shiftQuarter(id: QuarterId, delta: number): QuarterSpan {
  const parsed = parseQuarterId(id);
  if (!parsed) return quarterFromIso(new Date().toISOString());
  const [y, qPart] = parsed.split("-Q");
  let year = Number(y);
  let q = Number(qPart) + delta;
  while (q < 1) {
    q += 4;
    year -= 1;
  }
  while (q > 4) {
    q -= 4;
    year += 1;
  }
  return quarterSpan(year, q as 1 | 2 | 3 | 4);
}

/** Window of consecutive quarters starting at `anchor` (inclusive). */
export function quarterWindow(anchor: QuarterId, count = 4): QuarterSpan[] {
  const first = parseQuarterId(anchor)
    ? quarterSpan(
        Number(anchor.slice(0, 4)),
        Number(anchor.slice(6)) as 1 | 2 | 3 | 4
      )
    : quarterFromIso(new Date().toISOString());
  const out: QuarterSpan[] = [first];
  let cur = first.id;
  for (let i = 1; i < count; i++) {
    const next = shiftQuarter(cur, 1);
    out.push(next);
    cur = next.id;
  }
  return out;
}

export function currentQuarterId(asOf = new Date().toISOString()): QuarterId {
  return quarterFromIso(asOf).id;
}

/**
 * Bar placement across a quarter column strip (0–1 fractions of the full window).
 * Returns null when the item has no usable dates and no target_quarter.
 */
export function barFractions(input: {
  start: string | null;
  end: string | null;
  target_quarter: string | null;
  window: QuarterSpan[];
}): { left: number; width: number } | null {
  const { window: win } = input;
  if (!win.length) return null;
  const winStart = win[0]!.start;
  const winEnd = win[win.length - 1]!.end;
  const winStartMs = Date.parse(`${winStart}T00:00:00Z`);
  const winEndMs = Date.parse(`${winEnd}T00:00:00Z`);
  const spanMs = winEndMs - winStartMs;
  if (spanMs <= 0) return null;

  let startIso = input.start;
  let endIso = input.end;
  if (!startIso && !endIso) {
    const q = parseQuarterId(input.target_quarter);
    if (!q) return null;
    const span = quarterSpan(Number(q.slice(0, 4)), Number(q.slice(6)) as 1 | 2 | 3 | 4);
    startIso = span.start;
    endIso = span.end;
  } else {
    startIso = startIso ?? endIso;
    endIso = endIso ?? startIso;
  }
  if (!startIso || !endIso) return null;

  let a = Date.parse(`${startIso.slice(0, 10)}T00:00:00Z`);
  let b = Date.parse(`${endIso.slice(0, 10)}T00:00:00Z`);
  if (b < a) [a, b] = [b, a];
  if (b < winStartMs || a > winEndMs) return null;

  const leftMs = Math.max(a, winStartMs);
  const rightMs = Math.min(b, winEndMs);
  const left = (leftMs - winStartMs) / spanMs;
  const width = Math.max((rightMs - leftMs) / spanMs, 0.02);
  return { left, width: Math.min(width, 1 - left) };
}
