/**
 * Gantt work counters (1.25.0): how often the chart rebuilt rows, link
 * geometry or asked the server for the schedule. Plain counters on
 * `window.__pmtuGanttPerf`, read by the performance report script and the
 * e2e specs to show that scrolling, zooming and hovering do not rebuild the
 * schedule. Costs one integer add per rebuild.
 */
export type GanttPerfCounters = {
  /** Outline rows built (buildGanttRows over the task list). */
  rowsBuilt: number;
  /** Link index rebuilt (layout changed: rows, zoom, density, data). */
  linkIndexBuilt: number;
  /** Connector paths worked out (only for links near the viewport). */
  linkGeometry: number;
  /** getGanttAction / getMasterGanttAction calls from this window. */
  fetches: number;
  /** Snapshots sent to / taken from the other window. */
  snapshotsSent: number;
  snapshotsApplied: number;
  /** Live refreshes skipped (hidden window, or the other window fetched). */
  refreshesSkipped: number;
  /** Schedules taken from a page re-render instead of a fetch (1.31). */
  serverSnapshots: number;
  /** Page re-renders whose schedule was the one already shown: no rebuild (1.32.1). */
  serverSnapshotsUnchanged: number;
  /** "Still current" messages taken from the other window instead of a fetch (1.32.1). */
  freshApplied: number;
  /** Renders of the Gantt body. */
  renders: number;
};

const KEY = "__pmtuGanttPerf";

export function ganttPerf(): GanttPerfCounters {
  const g = globalThis as typeof globalThis & { [KEY]?: GanttPerfCounters };
  if (!g[KEY]) {
    g[KEY] = {
      rowsBuilt: 0,
      linkIndexBuilt: 0,
      linkGeometry: 0,
      fetches: 0,
      snapshotsSent: 0,
      snapshotsApplied: 0,
      refreshesSkipped: 0,
      serverSnapshots: 0,
      serverSnapshotsUnchanged: 0,
      freshApplied: 0,
      renders: 0,
    };
  }
  return g[KEY]!;
}

export function countGantt(key: keyof GanttPerfCounters, n = 1) {
  if (typeof window === "undefined") return;
  ganttPerf()[key] += n;
}
