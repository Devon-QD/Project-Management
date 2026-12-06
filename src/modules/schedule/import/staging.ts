import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { dataDir } from "@/lib/persistence/db";
import {
  detectImportFormatOnly,
  isStreamedFormat,
  sizeError,
  XML_SNIFF_BYTES,
} from "@/modules/schedule/import/detect";
import { formatMb, importLimits } from "@/modules/schedule/import/limits";
import type { ImportFormat } from "@/modules/schedule/import/types";

/**
 * Import upload staging (1.27.0). Large schedule files arrive in chunks
 * (each well under every proxy and middleware body cap) and are assembled
 * on disk, never in one request body or one Buffer:
 *
 *   <dataDir>/import-staging/<uploadId>/meta.json
 *   <dataDir>/import-staging/<uploadId>/chunks/<n>   while uploading
 *   <dataDir>/import-staging/<uploadId>/file         once complete
 *
 * Every worker sees the same directory, so chunks may land on any of them.
 * Uploads belong to one user in one organisation; ids are random UUIDs and
 * every call checks the owner. Leftovers are removed after STAGING_TTL_MS.
 */

export const STAGING_TTL_MS = 6 * 60 * 60 * 1000;
/** Uploads one user may have open at once. */
export const MAX_OPEN_UPLOADS_PER_USER = 8;

export type StagedUploadMeta = {
  id: string;
  org_id: string;
  user_id: string;
  filename: string;
  size: number;
  chunk_bytes: number;
  chunks: number;
  created_at: number;
  status: "uploading" | "complete";
  sha256?: string;
  /** Detected on completion. "zip" until the archive is unpacked. */
  format?: ImportFormat | "zip";
};

export class StagingError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
    this.name = "StagingError";
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function stagingRoot() {
  return path.join(dataDir(), "import-staging");
}

function uploadDir(id: string) {
  if (!UUID_RE.test(id)) throw new StagingError("Unknown upload.", 404);
  return path.join(stagingRoot(), id);
}

function readMeta(id: string): StagedUploadMeta | null {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(uploadDir(id), "meta.json"), "utf8")
    ) as StagedUploadMeta;
  } catch {
    return null;
  }
}

function writeMeta(meta: StagedUploadMeta) {
  const dir = uploadDir(meta.id);
  const tmp = path.join(dir, `meta.${process.pid}.${randomUUID()}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(meta), { mode: 0o600 });
  fs.renameSync(tmp, path.join(dir, "meta.json"));
}

export type UploadOwner = { org_id: string; user_id: string };

/** The upload, if `owner` may use it. Throws 404 otherwise (never 403: ids are secret). */
export function getStagedUpload(id: string, owner: UploadOwner): StagedUploadMeta {
  const meta = readMeta(id);
  if (!meta || meta.org_id !== owner.org_id || meta.user_id !== owner.user_id) {
    throw new StagingError("Upload not found or expired. Choose the file again.", 404);
  }
  if (Date.now() - meta.created_at > STAGING_TTL_MS) {
    deleteStagedUpload(id);
    throw new StagingError("Upload expired. Choose the file again.", 404);
  }
  return meta;
}

export function stagedFilePath(meta: StagedUploadMeta) {
  return path.join(uploadDir(meta.id), "file");
}

/** Scratch path inside the upload's directory (unpacked ZIP entry, .mpp → XML). */
export function stagedWorkPath(meta: StagedUploadMeta, name: string) {
  if (!/^[a-z0-9._-]+$/i.test(name)) throw new StagingError("Bad work file name.");
  return path.join(uploadDir(meta.id), name);
}

export function deleteStagedUpload(id: string) {
  try {
    fs.rmSync(uploadDir(id), { recursive: true, force: true });
  } catch {
    // already gone
  }
}

function dirBytes(dir: string): number {
  let total = 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) total += dirBytes(p);
    else if (ent.isFile()) total += fs.statSync(p).size;
  }
  return total;
}

/** Remove expired uploads; returns open uploads per user and bytes in use. */
export function sweepStaging(now = Date.now()) {
  const root = stagingRoot();
  const perUser = new Map<string, number>();
  let bytes = 0;
  if (!fs.existsSync(root)) return { perUser, bytes };
  for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
    if (!ent.isDirectory() || !UUID_RE.test(ent.name)) continue;
    const meta = readMeta(ent.name);
    const dir = path.join(root, ent.name);
    const born = meta?.created_at ?? fs.statSync(dir).mtimeMs;
    if (now - born > STAGING_TTL_MS) {
      fs.rmSync(dir, { recursive: true, force: true });
      continue;
    }
    if (meta) {
      const k = `${meta.org_id}\u0000${meta.user_id}`;
      perUser.set(k, (perUser.get(k) ?? 0) + 1);
    }
    try {
      bytes += dirBytes(dir);
    } catch {
      // raced with a delete
    }
  }
  return { perUser, bytes };
}

function ext(filename: string) {
  return filename.toLowerCase().split(".").pop() ?? "";
}

/** Largest size this file name may declare (streamed vs. read-whole formats). */
export function maxBytesForName(filename: string) {
  const limits = importLimits();
  const e = ext(filename);
  return ["xml", "mpp", "mpt", "zip"].includes(e)
    ? limits.maxUploadBytes
    : limits.maxBufferedBytes;
}

function freeDiskBytes(dir: string): number | null {
  try {
    const s = fs.statfsSync(dir);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

export function createStagedUpload(
  owner: UploadOwner,
  input: { filename: string; size: number }
): StagedUploadMeta {
  const limits = importLimits();
  const filename = path.basename(String(input.filename ?? "").replace(/\\/g, "/")).slice(0, 255);
  const size = Number(input.size);
  if (!filename || filename.startsWith(".")) {
    throw new StagingError("The file needs a name with an extension.");
  }
  if (!Number.isSafeInteger(size) || size <= 0) {
    throw new StagingError("The file is empty.");
  }
  const max = maxBytesForName(filename);
  if (size > max) {
    const streamed = max === limits.maxUploadBytes;
    throw new StagingError(
      streamed
        ? `${filename} is ${formatMb(size)}; the import limit is ${formatMb(max)}.`
        : `${filename} is ${formatMb(size)}; .${ext(filename)} files are read whole and are limited to ${formatMb(max)}. Microsoft Project XML, .mpp or a ZIP of one can be up to ${formatMb(limits.maxUploadBytes)}.`,
      413
    );
  }
  const { perUser, bytes } = sweepStaging();
  const open = perUser.get(`${owner.org_id}\u0000${owner.user_id}`) ?? 0;
  if (open >= MAX_OPEN_UPLOADS_PER_USER) {
    throw new StagingError(
      "You have several imports in progress. Finish or cancel one, then try again.",
      429
    );
  }
  // ZIP may unpack to its own size again (capped), .mpp converts to XML.
  const reserve = ext(filename) === "zip" ? size + limits.zip.maxUncompressedBytes : size * 3;
  const globalCap = Math.max(1024 * 1024 * 1024, limits.maxUploadBytes * 8);
  if (bytes + size > globalCap) {
    throw new StagingError(
      "The server is busy with other large imports. Try again in a few minutes.",
      503
    );
  }
  fs.mkdirSync(stagingRoot(), { recursive: true, mode: 0o700 });
  const free = freeDiskBytes(stagingRoot());
  if (free != null && free < Math.min(reserve, size * 12) + 256 * 1024 * 1024) {
    throw new StagingError(
      "Not enough free disk space on the server for this import.",
      507
    );
  }
  const meta: StagedUploadMeta = {
    id: randomUUID(),
    org_id: owner.org_id,
    user_id: owner.user_id,
    filename,
    size,
    chunk_bytes: limits.chunkBytes,
    chunks: Math.ceil(size / limits.chunkBytes),
    created_at: Date.now(),
    status: "uploading",
  };
  fs.mkdirSync(path.join(uploadDir(meta.id), "chunks"), { recursive: true, mode: 0o700 });
  writeMeta(meta);
  return meta;
}

export function putStagedChunk(
  id: string,
  owner: UploadOwner,
  index: number,
  bytes: Uint8Array
) {
  const meta = getStagedUpload(id, owner);
  if (meta.status !== "uploading") throw new StagingError("Upload already finished.", 409);
  if (!Number.isInteger(index) || index < 0 || index >= meta.chunks) {
    throw new StagingError("Chunk number out of range.");
  }
  const expected =
    index === meta.chunks - 1 ? meta.size - index * meta.chunk_bytes : meta.chunk_bytes;
  if (bytes.byteLength !== expected) {
    throw new StagingError(
      `Chunk ${index + 1} is ${bytes.byteLength} bytes; expected ${expected}.`
    );
  }
  const dir = path.join(uploadDir(id), "chunks");
  const tmp = path.join(dir, `${index}.${randomUUID()}.part`);
  fs.writeFileSync(tmp, bytes, { mode: 0o600 });
  fs.renameSync(tmp, path.join(dir, String(index)));
  return { received: index, chunks: meta.chunks };
}

function sniffHead(file: string, n: number) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(n);
    const read = fs.readSync(fd, buf, 0, n, 0);
    return new Uint8Array(buf.buffer, buf.byteOffset, read);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Join the chunks into one file (streaming, with SHA-256), then detect the
 * format from the name and first bytes. Idempotent once complete.
 */
export async function completeStagedUpload(
  id: string,
  owner: UploadOwner
): Promise<StagedUploadMeta> {
  const meta = getStagedUpload(id, owner);
  if (meta.status === "complete") return meta;
  const dir = uploadDir(id);
  const chunkDir = path.join(dir, "chunks");
  const missing: number[] = [];
  for (let i = 0; i < meta.chunks; i++) {
    if (!fs.existsSync(path.join(chunkDir, String(i)))) missing.push(i + 1);
  }
  if (missing.length) {
    throw new StagingError(
      `Upload is missing ${missing.length} part(s) (${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ", …" : ""}).`,
      409
    );
  }
  const out = path.join(dir, `file.${randomUUID()}.part`);
  const hash = createHash("sha256");
  const fd = fs.openSync(out, "w", 0o600);
  let written = 0;
  try {
    for (let i = 0; i < meta.chunks; i++) {
      const buf = await fs.promises.readFile(path.join(chunkDir, String(i)));
      hash.update(buf);
      let off = 0;
      while (off < buf.length) off += fs.writeSync(fd, buf, off, buf.length - off);
      written += buf.length;
    }
  } finally {
    fs.closeSync(fd);
  }
  if (written !== meta.size) {
    fs.rmSync(out, { force: true });
    throw new StagingError("Upload size does not match what was announced.", 409);
  }
  fs.renameSync(out, path.join(dir, "file"));
  fs.rmSync(chunkDir, { recursive: true, force: true });
  const head = sniffHead(path.join(dir, "file"), XML_SNIFF_BYTES);
  let format: StagedUploadMeta["format"];
  const zipMagic = head[0] === 0x50 && head[1] === 0x4b && (head[2] === 3 || head[2] === 5);
  // Excel workbooks are ZIP packages too: a ZIP is a schedule archive only
  // when it is named .zip or is not a format the detector knows by name.
  const asZip =
    zipMagic &&
    (ext(meta.filename) === "zip" || !detectImportFormatOnly(meta.filename, head).ok);
  if (asZip) {
    format = "zip";
  } else {
    const detected = detectImportFormatOnly(meta.filename, head);
    if (!detected.ok) {
      deleteStagedUpload(id);
      throw new StagingError(detected.error);
    }
    const tooBig = sizeError(detected.format, meta.size);
    if (tooBig) {
      deleteStagedUpload(id);
      throw new StagingError(tooBig, 413);
    }
    format = detected.format;
  }
  const done: StagedUploadMeta = {
    ...meta,
    status: "complete",
    sha256: hash.digest("hex"),
    format,
  };
  writeMeta(done);
  return done;
}

/** Whole staged file in memory, for formats that are parsed whole. */
export function readStagedBytes(meta: StagedUploadMeta, file = stagedFilePath(meta)) {
  const size = fs.statSync(file).size;
  if (size > importLimits().maxBufferedBytes && !isStreamedFormatName(meta.filename)) {
    throw new StagingError(sizeError("csv", size) ?? "File too large.", 413);
  }
  return new Uint8Array(fs.readFileSync(file));
}

function isStreamedFormatName(filename: string) {
  const e = ext(filename);
  return e === "xml" || e === "mpp" || e === "mpt" || e === "zip";
}

export { isStreamedFormat };
