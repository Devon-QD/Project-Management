/**
 * Schedule import limits (1.27.0). One place for every cap on the import
 * path, read from the environment so an install can raise or lower them
 * without a rebuild:
 *
 * - PM_TU_IMPORT_MAX_MB (default 100, at most 250): largest upload. Microsoft
 *   Project XML, .mpp and ZIP files are streamed, so this is disk, not RAM.
 * - PM_TU_IMPORT_MAX_BUFFERED_MB (default 32): formats that are still read
 *   whole (CSV, Excel, XER, P6 XML, other MPXJ formats).
 * - PM_TU_IMPORT_MAX_TASKS (default 50,000, at most 100,000).
 * - PM_TU_IMPORT_ZIP_MAX_MB (default 1,024): total unpacked size of a ZIP;
 *   PM_TU_IMPORT_ZIP_MAX_RATIO (default 200) and PM_TU_IMPORT_ZIP_MAX_ENTRIES
 *   (default 1,000) stop ZIP bombs.
 * - PM_TU_IMPORT_CONCURRENCY (default 1, at most 8): imports running at once
 *   across all app workers; the rest wait in a queue.
 * - PM_TU_IMPORT_JAVA_HEAP_MB (default 768): heap for the .mpp converter.
 *
 * The browser gets the numbers it needs from the upload API, never from env.
 */

export const IMPORT_MAX_MB_DEFAULT = 100;
export const IMPORT_MAX_MB_CEILING = 250;
export const IMPORT_MAX_TASKS_DEFAULT = 50_000;
export const IMPORT_MAX_TASKS_CEILING = 100_000;
/** Upload chunk: under every proxy / middleware body cap on the way in. */
export const IMPORT_CHUNK_BYTES = 4 * 1024 * 1024;

const MB = 1024 * 1024;

function envNumber(
  env: Record<string, string | undefined>,
  key: string,
  fallback: number,
  min: number,
  max: number
) {
  const raw = env[key];
  if (raw == null || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

export type ImportLimits = {
  /** Largest upload, bytes. */
  maxUploadBytes: number;
  /** Largest file for formats parsed in memory, bytes. */
  maxBufferedBytes: number;
  maxTasks: number;
  zip: {
    maxEntries: number;
    maxUncompressedBytes: number;
    /** Unpacked ÷ packed, per entry. */
    maxRatio: number;
  };
  concurrency: number;
  javaHeapMb: number;
  chunkBytes: number;
};

export function importLimits(
  env: Record<string, string | undefined> = process.env
): ImportLimits {
  const maxMb = envNumber(env, "PM_TU_IMPORT_MAX_MB", IMPORT_MAX_MB_DEFAULT, 1, IMPORT_MAX_MB_CEILING);
  const bufferedMb = envNumber(env, "PM_TU_IMPORT_MAX_BUFFERED_MB", 32, 1, maxMb);
  return {
    maxUploadBytes: maxMb * MB,
    maxBufferedBytes: bufferedMb * MB,
    maxTasks: envNumber(
      env,
      "PM_TU_IMPORT_MAX_TASKS",
      IMPORT_MAX_TASKS_DEFAULT,
      1,
      IMPORT_MAX_TASKS_CEILING
    ),
    zip: {
      maxEntries: envNumber(env, "PM_TU_IMPORT_ZIP_MAX_ENTRIES", 1000, 1, 10_000),
      maxUncompressedBytes:
        envNumber(env, "PM_TU_IMPORT_ZIP_MAX_MB", 1024, 1, 4096) * MB,
      maxRatio: envNumber(env, "PM_TU_IMPORT_ZIP_MAX_RATIO", 200, 2, 10_000),
    },
    concurrency: envNumber(env, "PM_TU_IMPORT_CONCURRENCY", 1, 1, 8),
    javaHeapMb: envNumber(env, "PM_TU_IMPORT_JAVA_HEAP_MB", 768, 128, 8192),
    chunkBytes: IMPORT_CHUNK_BYTES,
  };
}

export function formatMb(bytes: number) {
  const mb = bytes / MB;
  return `${mb >= 10 ? Math.round(mb) : Math.round(mb * 10) / 10} MB`;
}

let cachedTasksRaw: string | undefined | null = null;
let cachedTasks = IMPORT_MAX_TASKS_DEFAULT;

/** importLimits().maxTasks, cheap enough for a parser's row loop. */
export function maxImportTasks(): number {
  const raw = process.env.PM_TU_IMPORT_MAX_TASKS;
  if (raw !== cachedTasksRaw) {
    cachedTasksRaw = raw;
    cachedTasks = importLimits({ PM_TU_IMPORT_MAX_TASKS: raw }).maxTasks;
  }
  return cachedTasks;
}
