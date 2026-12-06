/**
 * Levelling priority (1.41), as Microsoft Project's Priority field: 0 to
 * 1000, 500 by default. Levelling delays lower numbers first, and a task at
 * 1000 ("Do not level") never moves.
 *
 * A task keeps its everyday priority (low, medium, high, critical). Without
 * its own number it levels at that priority's number: 200, 500, 700, 900.
 * Pure (no I/O).
 */

export const LEVEL_PRIORITY_MIN = 0;
export const LEVEL_PRIORITY_MAX = 1000;
/** Project's "Do not level". */
export const DO_NOT_LEVEL = 1000;

/** The number each everyday priority levels at (and writes to Project XML). */
export const PRIORITY_NUMBER: Record<string, number> = {
  low: 200,
  medium: 500,
  high: 700,
  critical: 900,
};

export function priorityNumber(priority: string | null | undefined): number {
  return PRIORITY_NUMBER[priority ?? ""] ?? 500;
}

/** Project's 0–1000 as an everyday priority (imports). */
export function priorityFromNumber(n: number): "low" | "medium" | "high" | "critical" {
  if (n <= 200) return "low";
  if (n <= 500) return "medium";
  if (n <= 750) return "high";
  return "critical";
}

/** A whole number from 0 to 1000, or null for anything else. */
export function normalizeLevelPriority(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(LEVEL_PRIORITY_MAX, Math.max(LEVEL_PRIORITY_MIN, Math.round(n)));
}

/** The number levelling uses: the task's own, else its everyday priority's. */
export function levelPriorityOf(t: { priority?: string | null; level_priority?: number | null }): number {
  return normalizeLevelPriority(t.level_priority) ?? priorityNumber(t.priority);
}

/**
 * What to store for a number read from a file: null when the everyday
 * priority it maps to says the same (500 → medium), so ordinary files add
 * nothing.
 */
export function storedLevelPriority(n: number | null | undefined): number | null {
  const v = normalizeLevelPriority(n);
  if (v == null) return null;
  return priorityNumber(priorityFromNumber(v)) === v ? null : v;
}

export const LEVEL_ORDERS = ["standard", "priority"] as const;
export type LevelOrder = (typeof LEVEL_ORDERS)[number];

export const LEVEL_ORDER_LABEL: Record<LevelOrder, string> = {
  standard: "Standard",
  priority: "Priority, Standard",
};

export const LEVEL_ORDER_HINT: Record<LevelOrder, string> = {
  standard: "Earliest start first, then least float, then priority, as Project's Standard order.",
  priority: "Higher priority first (0–1000), then the standard order, as Project's Priority, Standard.",
};
