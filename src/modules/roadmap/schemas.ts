import { z } from "zod";

/** Monday.com / Linear-style horizons. Null = backlog / unplaced. */
export const ROADMAP_HORIZONS = ["now", "next", "later"] as const;

export const roadmapHorizonSchema = z.enum(ROADMAP_HORIZONS).nullable();

/** Stored as YYYY-Qn (e.g. 2026-Q1). */
export const targetQuarterSchema = z
  .string()
  .regex(/^\d{4}-Q[1-4]$/, "Use YYYY-Qn")
  .nullable();

export const moveRoadmapItemSchema = z.object({
  kind: z.enum(["project", "task"]),
  id: z.string().uuid(),
  version: z.number().int().min(1),
  roadmap_horizon: roadmapHorizonSchema,
  target_quarter: targetQuarterSchema.optional(),
});

export type MoveRoadmapItemInput = z.infer<typeof moveRoadmapItemSchema>;

export const ROADMAP_MODES = ["horizons", "quarterly"] as const;
export type RoadmapMode = (typeof ROADMAP_MODES)[number];

export const ROADMAP_SWIMLANES = ["none", "project", "team"] as const;
export type RoadmapSwimlane = (typeof ROADMAP_SWIMLANES)[number];
