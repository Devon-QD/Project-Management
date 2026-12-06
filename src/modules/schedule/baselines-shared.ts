/**
 * Baseline shapes and Project's baseline numbers (1.38), for the browser
 * and the server alike (the store is in baselines.ts).
 */

/**
 * One task in a baseline: its dates, and (1.38) its duration, work and own
 * cost as they were when the baseline was saved. Baselines saved before
 * 1.38 have dates only.
 */
export type BaselineTask = {
  id: string;
  start_date: string | null;
  end_date: string | null;
  /** Working days on the task's calendar. */
  duration?: number | null;
  /** Planned hours (the task's own; summaries add up their subtasks). */
  work?: number | null;
  /** Schedule cost of the task's own assignments and figures (summaries add up). */
  cost?: number | null;
};

/**
 * The baseline's cost as it was spread when it was saved (1.38): what
 * earned value measures planned cost against, so a rate change later
 * doesn't move it.
 */
export type BaselineCosts = {
  total: number;
  /** Cost on tasks with no dates (in the total, not by day). */
  undated: number;
  uncoded: number;
  by_cost_code: Record<string, number>;
  /** Each day with cost, oldest first. */
  by_day: { date: string; cost: number }[];
};

export type Baseline = {
  id: string;
  org_id?: string | null;
  project_id: string;
  name: string;
  created_at: string;
  kind?: "manual" | "contract_programme" | "eot" | null;
  contract_id?: string | null;
  /** Microsoft Project's baseline number, 0 (Baseline) to 10 (1.38); null = not numbered. */
  slot?: number | null;
  costs?: BaselineCosts | null;
  tasks: BaselineTask[];
};

/** Project's baseline numbers: 0 is “Baseline”, then Baseline 1 to Baseline 10. */
export const BASELINE_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

export function baselineSlotLabel(slot: number): string {
  return slot === 0 ? "Baseline" : `Baseline ${slot}`;
}
