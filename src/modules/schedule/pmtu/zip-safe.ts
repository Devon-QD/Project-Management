import { unzipSync, zipSync, strToU8 } from "fflate";

import {
  MAX_PMTU_BYTES,
  MAX_PMTU_ENTRIES,
  MAX_PMTU_UNCOMPRESSED_BYTES,
} from "@/modules/schedule/pmtu/types";

/**
 * Reject zip-slip and other unsafe archive entry names.
 * Allowed: relative paths with `/` separators, no `.` / `..` segments, no absolute.
 */
export function assertSafeZipPath(entry: string): string {
  const raw = entry.replace(/\\/g, "/").trim();
  if (!raw) throw new Error("Archive entry has an empty path.");
  if (raw.startsWith("/") || /^[A-Za-z]:\//.test(raw)) {
    throw new Error(`Unsafe archive path (absolute): ${entry}`);
  }
  const parts = raw.split("/");
  for (const part of parts) {
    if (!part || part === "." || part === "..") {
      throw new Error(`Unsafe archive path: ${entry}`);
    }
    if (part.includes("\0")) {
      throw new Error(`Unsafe archive path (nul): ${entry}`);
    }
  }
  return parts.join("/");
}

export function zipEntries(
  files: Record<string, Uint8Array>
): Uint8Array {
  const safe: Record<string, Uint8Array> = {};
  for (const [path, bytes] of Object.entries(files)) {
    const key = assertSafeZipPath(path);
    safe[key] = bytes;
  }
  const out = zipSync(safe, { level: 6 });
  if (out.byteLength > MAX_PMTU_BYTES) {
    throw new Error(
      `Package exceeds ${MAX_PMTU_BYTES / 1024 / 1024} MB compressed limit.`
    );
  }
  return out;
}

export function unzipEntries(
  archive: Uint8Array,
  opts?: { maxBytes?: number }
): Map<string, Uint8Array> {
  const maxCompressed = opts?.maxBytes ?? MAX_PMTU_BYTES;
  if (archive.byteLength > maxCompressed) {
    throw new Error(
      `Package exceeds ${maxCompressed / 1024 / 1024} MB size limit.`
    );
  }
  let raw: Record<string, Uint8Array>;
  try {
    raw = unzipSync(archive);
  } catch {
    throw new Error("Invalid or corrupt .pmtu archive.");
  }
  const keys = Object.keys(raw);
  if (keys.length > MAX_PMTU_ENTRIES) {
    throw new Error(`Package has too many entries (max ${MAX_PMTU_ENTRIES}).`);
  }
  let total = 0;
  const out = new Map<string, Uint8Array>();
  for (const [path, bytes] of Object.entries(raw)) {
    const safe = assertSafeZipPath(path);
    total += bytes.byteLength;
    if (total > MAX_PMTU_UNCOMPRESSED_BYTES) {
      throw new Error(
        `Package uncompressed size exceeds ${MAX_PMTU_UNCOMPRESSED_BYTES / 1024 / 1024} MB.`
      );
    }
    out.set(safe, bytes);
  }
  return out;
}

/** Build a malicious-looking zip for tests (bypasses assertSafeZipPath on write). */
export function zipUnsafeForTests(
  files: Record<string, string | Uint8Array>
): Uint8Array {
  const body: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(files)) {
    body[k] = typeof v === "string" ? strToU8(v) : v;
  }
  return zipSync(body, { level: 0 });
}
