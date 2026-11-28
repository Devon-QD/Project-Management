/** Window of Gantt rows to render. Off-screen rows stay as pad height. */

export const GANTT_ROW_H = 36;
export const GANTT_OVERSCAN = 12;
/** SSR / first paint guess — covers ~72vh chart + sticky header. */
export const GANTT_DEFAULT_VIEWPORT = 720;

export type VirtualWindow = {
  start: number;
  end: number;
  padTop: number;
  padBottom: number;
  rendered: number;
  total: number;
};

export function virtualWindow(input: {
  scrollTop: number;
  viewportHeight: number;
  rowCount: number;
  rowHeight?: number;
  overscan?: number;
}): VirtualWindow {
  const rowH = input.rowHeight ?? GANTT_ROW_H;
  const overscan = input.overscan ?? GANTT_OVERSCAN;
  const total = Math.max(0, Math.floor(input.rowCount));
  if (total === 0 || rowH <= 0) {
    return { start: 0, end: 0, padTop: 0, padBottom: 0, rendered: 0, total };
  }
  const top = Math.max(0, input.scrollTop);
  const vh = Math.max(1, input.viewportHeight);
  const start = Math.max(0, Math.floor(top / rowH) - overscan);
  const visible = Math.ceil(vh / rowH) + 1;
  const end = Math.min(total, start + visible + overscan);
  return {
    start,
    end,
    padTop: start * rowH,
    padBottom: (total - end) * rowH,
    rendered: Math.max(0, end - start),
    total,
  };
}

/** Scroll offset that puts `index` near the top third of the pane. */
export function scrollTopForIndex(
  index: number,
  viewportHeight: number,
  rowHeight = GANTT_ROW_H
) {
  return Math.max(0, index * rowHeight - Math.max(0, viewportHeight) / 3);
}
