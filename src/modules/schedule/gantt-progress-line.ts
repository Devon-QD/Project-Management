/**
 * The Gantt's progress line (1.35), as Microsoft Project's Format › Gridlines
 * › Progress Lines: a line down the chart at the status date that bends, on
 * each task under way or due, to how far along its bar the task really is.
 * A peak to the left is behind schedule, to the right ahead. Finished tasks,
 * and tasks not due yet, keep the line straight.
 *
 * Progress is placed along the bar in calendar days, as Project draws it.
 */
export type ProgressLineRow = {
  /** Inclusive day span (days since epoch); null = undated or not a task row. */
  span: { start: number; end: number } | null;
  /** 0–100. */
  progress: number;
  /** A summary row: the line passes it straight. */
  summary: boolean;
  closed: boolean;
};

/**
 * Points of the line for rows `from`–`to` (exclusive), as an SVG polyline
 * `points` string. `x(day)` is the left edge of a day; the status date line
 * is the end of `asOf`.
 */
export function progressLinePoints(
  rows: readonly ProgressLineRow[],
  opts: { from: number; to: number; asOf: number; x: (day: number) => number; px: number; rowH: number }
): string {
  const { from, to, asOf, x, px, rowH } = opts;
  const asX = x(asOf) + px;
  const out: string[] = [];
  const pt = (a: number, b: number) => out.push(`${Math.round(a * 10) / 10},${Math.round(b * 10) / 10}`);
  for (let i = from; i < to; i++) {
    const r = rows[i];
    const top = i * rowH;
    pt(asX, top);
    if (r && r.span && !r.summary && !r.closed && r.progress < 100 && r.span.start <= asOf) {
      const left = x(r.span.start);
      const right = x(r.span.end) + px;
      pt(left + ((right - left) * Math.max(0, r.progress)) / 100, top + rowH / 2);
    }
    pt(asX, top + rowH);
  }
  return out.join(" ");
}
