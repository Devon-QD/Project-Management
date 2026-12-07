import { z } from "zod";

/** Native EdgeProjects package format version (v1 = schedule-focused). */
export const PMTU_FORMAT_VERSION = 1 as const;

export const PMTU_FORMAT_ID = "pmtu" as const;

export const PMTU_EXTENSION = ".pmtu" as const;

/** Compressed archive size cap. */
export const MAX_PMTU_BYTES = 16 * 1024 * 1024;

/** Sum of uncompressed entry sizes. */
export const MAX_PMTU_UNCOMPRESSED_BYTES = 48 * 1024 * 1024;

export const MAX_PMTU_ENTRIES = 64;

export const PMTU_MODES = ["schedule-only"] as const;
export type PmtuMode = (typeof PMTU_MODES)[number];

/** Paths allowed inside a v1 schedule-only package (relative, forward slashes). */
export const PMTU_V1_PATHS = [
  "manifest.json",
  "schedule/project.json",
  "schedule/tasks.json",
  "schedule/calendars.json",
  "schedule/resources.json",
  "schedule/assignments.json",
  "schedule/baselines.json",
  /** Saved Gantt views (1.8.0+); optional, older packages have none. */
  "schedule/views.json",
  /**
   * Task comments with replies and pinned key decisions, and status pulses
   * (1.11.0+); input requests (1.12.0+); At risk / Blocked episodes, whose
   * entries are the pulses (1.46.0+); optional, older packages have none.
   */
  "schedule/activity.json",
  /** Handover notes at the top of the project (1.13.0+); optional. */
  "schedule/handover.json",
  /**
   * Meeting notes with their attendees (by name) and the tasks made from
   * them (1.14.0+); optional, older packages have none.
   */
  "notes/meeting-notes.json",
  "files/index.json",
] as const;

export type PmtuV1Path = (typeof PMTU_V1_PATHS)[number];

export const pmtuManifestSchema = z.object({
  format: z.literal(PMTU_FORMAT_ID),
  formatVersion: z.literal(PMTU_FORMAT_VERSION),
  appVersion: z.string().min(1).max(64),
  exportedAt: z.string().min(1).max(64),
  projectId: z.string().uuid(),
  projectCode: z.string().max(64).nullable(),
  projectName: z.string().max(200),
  mode: z.enum(PMTU_MODES),
  contents: z.array(z.string().min(1).max(200)).min(1).max(MAX_PMTU_ENTRIES),
  checksums: z.record(z.string(), z.string().regex(/^sha256:[a-f0-9]{64}$/)),
  compatibility: z.object({
    minFormatVersion: z.number().int().positive(),
    maxFormatVersion: z.number().int().positive(),
  }),
});

export type PmtuManifest = z.infer<typeof pmtuManifestSchema>;

export type PmtuPackedFile = {
  path: string;
  bytes: Uint8Array;
};

export type PmtuPackResult = {
  bytes: Uint8Array;
  filename: string;
  manifest: PmtuManifest;
};

export type PmtuUnpackResult = {
  manifest: PmtuManifest;
  files: Map<string, Uint8Array>;
};
