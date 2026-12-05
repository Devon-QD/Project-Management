/** Design tokens from SPEC §6 — status, health, priority. */

export const STATUS = {
  not_started: {
    key: "not_started",
    label: "Not started",
    color: "#94A3B8",
  },
  in_progress: {
    key: "in_progress",
    label: "In progress",
    color: "#2563EB",
  },
  under_review: {
    key: "under_review",
    label: "Under review",
    color: "#7C3AED",
  },
  on_hold: {
    key: "on_hold",
    label: "On hold",
    color: "#F59E0B",
  },
  at_risk: {
    key: "at_risk",
    label: "At risk",
    color: "#F26B1D",
  },
  delayed: {
    key: "delayed",
    label: "Delayed",
    color: "#DC2626",
  },
  blocked: {
    key: "blocked",
    label: "Blocked",
    color: "#DC2626",
  },
  complete: {
    key: "complete",
    label: "Complete",
    color: "#16A34A",
  },
  cancelled: {
    key: "cancelled",
    label: "Cancelled",
    color: "#475569",
  },
} as const;

export type StatusKey = keyof typeof STATUS;

export const HEALTH = {
  on_track: {
    key: "on_track",
    label: "On track",
    // Light-mode --health-on-track: --status-on-track (#0284C7) toward ink.
    color: "#076194",
  },
  at_risk: {
    key: "at_risk",
    label: "At risk",
    // Light-mode --health-at-risk: --status-at-risk (#D97706) toward ink.
    color: "#854F14",
  },
  delayed: {
    key: "delayed",
    label: "Delayed",
    // Light-mode --health-delayed: --status-blocked (#E11D48) toward ink.
    color: "#AF1C40",
  },
  no_data: {
    key: "no_data",
    label: "No data",
    color: "#71717A",
  },
} as const;

export type HealthKey = keyof typeof HEALTH;

export const PRIORITY = {
  low: { key: "low", label: "Low", color: "#94A3B8" },
  medium: { key: "medium", label: "Medium", color: "#2563EB" },
  high: { key: "high", label: "High", color: "#F26B1D" },
  critical: { key: "critical", label: "Critical", color: "#DC2626" },
} as const;

export type PriorityKey = keyof typeof PRIORITY;

export const MOTION = {
  durationMs: 180,
  ease: "ease-out",
} as const;
