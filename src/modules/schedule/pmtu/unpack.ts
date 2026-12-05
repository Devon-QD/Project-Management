import { z } from "zod";

import { sha256Digest, utf8Bytes } from "@/modules/schedule/pmtu/checksum";
import {
  PMTU_FORMAT_VERSION,
  PMTU_V1_PATHS,
  MAX_PMTU_BYTES,
  pmtuManifestSchema,
  type PmtuManifest,
  type PmtuUnpackResult,
} from "@/modules/schedule/pmtu/types";
import { assertSafeZipPath, unzipEntries } from "@/modules/schedule/pmtu/zip-safe";

const REQUIRED_V1 = [
  "manifest.json",
  "schedule/project.json",
  "schedule/tasks.json",
  "schedule/calendars.json",
  "schedule/resources.json",
  "schedule/assignments.json",
  "schedule/baselines.json",
  "files/index.json",
] as const;

function decodeJson<T>(bytes: Uint8Array, path: string, schema: z.ZodType<T>): T {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`Invalid UTF-8 in ${path}.`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    throw new Error(`Invalid JSON in ${path}.`);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Schema mismatch in ${path}.`);
  }
  return parsed.data;
}

/**
 * Unpack and validate a `.pmtu` archive: zip-slip reject, size limits,
 * required paths, format version, and per-file checksums.
 */
export function unpackPmtu(
  archive: Uint8Array,
  opts?: { maxBytes?: number }
): PmtuUnpackResult {
  const files = unzipEntries(archive, {
    maxBytes: opts?.maxBytes ?? MAX_PMTU_BYTES,
  });

  for (const path of files.keys()) {
    assertSafeZipPath(path);
  }

  const manifestBytes = files.get("manifest.json");
  if (!manifestBytes) {
    throw new Error("Missing manifest.json in package.");
  }

  const manifest = decodeJson(manifestBytes, "manifest.json", pmtuManifestSchema);

  if (manifest.formatVersion !== PMTU_FORMAT_VERSION) {
    throw new Error(
      `Unsupported .pmtu format version ${manifest.formatVersion} (expected ${PMTU_FORMAT_VERSION}).`
    );
  }
  if (
    manifest.compatibility.minFormatVersion > PMTU_FORMAT_VERSION ||
    manifest.compatibility.maxFormatVersion < PMTU_FORMAT_VERSION
  ) {
    throw new Error("Package compatibility range does not include this app.");
  }

  const allowed = new Set<string>(PMTU_V1_PATHS);
  for (const path of files.keys()) {
    if (!allowed.has(path)) {
      throw new Error(`Unexpected package entry: ${path}`);
    }
  }
  for (const path of REQUIRED_V1) {
    if (!files.has(path)) {
      throw new Error(`Missing required package entry: ${path}`);
    }
  }

  const contentSet = new Set(manifest.contents);
  if (!contentSet.has("manifest.json")) {
    throw new Error("Manifest contents must list manifest.json.");
  }
  for (const path of contentSet) {
    if (path === "manifest.json") continue;
    if (!files.has(path)) {
      throw new Error(`Manifest lists missing file: ${path}`);
    }
  }

  for (const [path, digest] of Object.entries(manifest.checksums)) {
    if (path === "manifest.json") {
      throw new Error("manifest.json must not list its own checksum.");
    }
    const bytes = files.get(path);
    if (!bytes) {
      throw new Error(`Checksum listed for missing file: ${path}`);
    }
    const actual = sha256Digest(bytes);
    if (actual !== digest) {
      throw new Error(`Checksum mismatch for ${path}.`);
    }
  }

  for (const path of files.keys()) {
    if (path === "manifest.json") continue;
    if (!manifest.checksums[path]) {
      throw new Error(`Missing checksum for ${path}.`);
    }
  }

  return { manifest, files };
}

export function readPmtuJson<T>(
  unpacked: PmtuUnpackResult,
  path: string,
  schema: z.ZodType<T>
): T {
  const bytes = unpacked.files.get(path);
  if (!bytes) throw new Error(`Missing ${path}.`);
  return decodeJson(bytes, path, schema);
}

/** Re-encode JSON for tests that mutate then re-pack. */
export function encodeJsonForPack(value: unknown): Uint8Array {
  return utf8Bytes(`${JSON.stringify(value, null, 2)}\n`);
}

export type { PmtuManifest };
