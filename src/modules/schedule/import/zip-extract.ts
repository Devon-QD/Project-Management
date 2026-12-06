import fs from "node:fs";
import { Transform, type TransformCallback } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";

import { assertSafeZipPath } from "@/modules/schedule/pmtu/zip-safe";

/**
 * Safe single-schedule ZIP reader for imports (1.27.0).
 *
 * Reads the central directory from disk (never the whole archive into RAM)
 * and refuses anything risky before a byte is inflated:
 * - more entries than allowed, multi-disk or encrypted archives;
 * - paths that are absolute, use `..`, drive letters or NUL bytes;
 * - symbolic links (Unix mode in the external attributes);
 * - declared sizes over the unpacked limit or ratio (ZIP bombs).
 * While inflating it counts bytes again, so an entry that lies about its size
 * stops at the limit, and it checks the CRC at the end.
 */

export type ZipLimits = {
  maxEntries: number;
  maxUncompressedBytes: number;
  maxRatio: number;
};

export type ZipEntry = {
  name: string;
  method: number;
  flags: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
};

export class ZipRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipRejectedError";
  }
}

const SCHEDULE_EXT = /\.(xml|mpp|mpt)$/i;
const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

function readAt(fd: number, position: number, length: number) {
  const buf = Buffer.alloc(length);
  let off = 0;
  while (off < length) {
    const n = fs.readSync(fd, buf, off, length - off, position + off);
    if (n === 0) break;
    off += n;
  }
  return off === length ? buf : buf.subarray(0, off);
}

function u64(buf: Buffer, at: number) {
  const v = buf.readBigUInt64LE(at);
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ZipRejectedError("ZIP file has an impossible size field.");
  }
  return Number(v);
}

function isIgnoredName(name: string) {
  const base = name.split("/").pop() ?? "";
  return name.startsWith("__MACOSX/") || base.startsWith("._") || base === ".DS_Store";
}

/** Central directory listing, validated. Throws ZipRejectedError. */
export function readZipDirectory(filePath: string, limits: ZipLimits): ZipEntry[] {
  const fd = fs.openSync(filePath, "r");
  try {
    const size = fs.fstatSync(fd).size;
    if (size < 22) throw new ZipRejectedError("Not a ZIP file (too short).");
    const tailLen = Math.min(size, 22 + 0xffff);
    const tail = readAt(fd, size - tailLen, tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD_SIG) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new ZipRejectedError("Not a ZIP file (no end record).");
    const disk = tail.readUInt16LE(eocd + 4);
    const cdDisk = tail.readUInt16LE(eocd + 6);
    let total = tail.readUInt16LE(eocd + 10);
    let cdSize = tail.readUInt32LE(eocd + 12);
    let cdOffset = tail.readUInt32LE(eocd + 16);
    if (disk !== 0 || cdDisk !== 0) {
      throw new ZipRejectedError("Split (multi-part) ZIP files are not supported.");
    }
    const needs64 = total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff;
    if (needs64 || (eocd >= 20 && tail.readUInt32LE(eocd - 20) === ZIP64_LOCATOR_SIG)) {
      if (eocd < 20 || tail.readUInt32LE(eocd - 20) !== ZIP64_LOCATOR_SIG) {
        throw new ZipRejectedError("ZIP64 file without its locator record.");
      }
      const recOffset = u64(tail, eocd - 20 + 8);
      const rec = readAt(fd, recOffset, 56);
      if (rec.length < 56 || rec.readUInt32LE(0) !== ZIP64_EOCD_SIG) {
        throw new ZipRejectedError("ZIP64 end record is missing or damaged.");
      }
      total = u64(rec, 32);
      cdSize = u64(rec, 40);
      cdOffset = u64(rec, 48);
    }
    if (total > limits.maxEntries) {
      throw new ZipRejectedError(
        `ZIP has ${total.toLocaleString("en")} entries; the limit is ${limits.maxEntries.toLocaleString("en")}.`
      );
    }
    if (cdOffset + cdSize > size || cdSize > 64 * 1024 * 1024) {
      throw new ZipRejectedError("ZIP directory points outside the file.");
    }
    const cd = readAt(fd, cdOffset, cdSize);
    const entries: ZipEntry[] = [];
    let p = 0;
    let declaredTotal = 0;
    for (let n = 0; n < total; n++) {
      if (p + 46 > cd.length || cd.readUInt32LE(p) !== CEN_SIG) {
        throw new ZipRejectedError("ZIP directory is damaged.");
      }
      const madeBy = cd.readUInt16LE(p + 4);
      const flags = cd.readUInt16LE(p + 8);
      const method = cd.readUInt16LE(p + 10);
      const crc32 = cd.readUInt32LE(p + 16);
      let compressedSize = cd.readUInt32LE(p + 20);
      let uncompressedSize = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const startDisk = cd.readUInt16LE(p + 34);
      const extAttr = cd.readUInt32LE(p + 38);
      let localHeaderOffset = cd.readUInt32LE(p + 42);
      const end = p + 46 + nameLen + extraLen + commentLen;
      if (end > cd.length) throw new ZipRejectedError("ZIP directory is damaged.");
      const nameBytes = cd.subarray(p + 46, p + 46 + nameLen);
      const name = nameBytes.toString(flags & 0x800 ? "utf8" : "latin1");
      // ZIP64 extra field (0x0001) carries the real sizes / offset.
      let e = p + 46 + nameLen;
      const extraEnd = e + extraLen;
      while (e + 4 <= extraEnd) {
        const id = cd.readUInt16LE(e);
        const len = cd.readUInt16LE(e + 2);
        if (id === 0x0001) {
          let f = e + 4;
          if (uncompressedSize === 0xffffffff && f + 8 <= e + 4 + len) {
            uncompressedSize = u64(cd, f);
            f += 8;
          }
          if (compressedSize === 0xffffffff && f + 8 <= e + 4 + len) {
            compressedSize = u64(cd, f);
            f += 8;
          }
          if (localHeaderOffset === 0xffffffff && f + 8 <= e + 4 + len) {
            localHeaderOffset = u64(cd, f);
          }
        }
        e += 4 + len;
      }
      p = end;
      if (name.includes("\0")) {
        throw new ZipRejectedError("ZIP entry name contains a NUL byte.");
      }
      if (name.endsWith("/")) continue; // directory
      try {
        assertSafeZipPath(name);
      } catch {
        throw new ZipRejectedError(`Unsafe path in ZIP: ${name.slice(0, 200)}`);
      }
      const unixMode = madeBy >> 8 === 3 ? extAttr >>> 16 : 0;
      if ((unixMode & 0o170000) === 0o120000) {
        throw new ZipRejectedError(`ZIP contains a symbolic link: ${name.slice(0, 200)}`);
      }
      if (startDisk !== 0) {
        throw new ZipRejectedError("Split (multi-part) ZIP files are not supported.");
      }
      if (flags & 0x1) {
        throw new ZipRejectedError("Encrypted ZIP files are not supported.");
      }
      declaredTotal += uncompressedSize;
      if (declaredTotal > limits.maxUncompressedBytes) {
        throw new ZipRejectedError(
          `ZIP unpacks to more than ${Math.round(limits.maxUncompressedBytes / 1048576)} MB.`
        );
      }
      if (localHeaderOffset + 30 > cdOffset) {
        throw new ZipRejectedError("ZIP entry points outside the file.");
      }
      entries.push({
        name,
        method,
        flags,
        crc32,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
    }
    return entries;
  } finally {
    fs.closeSync(fd);
  }
}

/** The one schedule file in the archive (ignores macOS metadata). */
export function pickScheduleEntry(entries: ZipEntry[], limits: ZipLimits): ZipEntry {
  const candidates = entries.filter(
    (e) => SCHEDULE_EXT.test(e.name) && !isIgnoredName(e.name)
  );
  if (!candidates.length) {
    throw new ZipRejectedError(
      "The ZIP has no Microsoft Project file in it (.xml, .mpp or .mpt)."
    );
  }
  if (candidates.length > 1) {
    const names = candidates.slice(0, 5).map((c) => c.name).join(", ");
    throw new ZipRejectedError(
      `The ZIP has ${candidates.length} schedule files (${names}${candidates.length > 5 ? ", …" : ""}). Put one schedule in the ZIP.`
    );
  }
  const entry = candidates[0]!;
  if (entry.method !== 0 && entry.method !== 8) {
    throw new ZipRejectedError(
      `ZIP compression method ${entry.method} is not supported (use standard Deflate).`
    );
  }
  if (entry.uncompressedSize > limits.maxUncompressedBytes) {
    throw new ZipRejectedError(
      `${entry.name} unpacks to more than ${Math.round(limits.maxUncompressedBytes / 1048576)} MB.`
    );
  }
  if (
    entry.method === 8 &&
    entry.uncompressedSize > 0 &&
    entry.uncompressedSize / Math.max(1, entry.compressedSize) > limits.maxRatio
  ) {
    throw new ZipRejectedError(
      `${entry.name} is compressed more than ${limits.maxRatio}:1, which looks like a ZIP bomb.`
    );
  }
  return entry;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32Update(crc: number, buf: Uint8Array): number {
  const native = (zlib as unknown as { crc32?: (d: Uint8Array, v?: number) => number }).crc32;
  if (native) return native(buf, crc);
  let c = ~crc >>> 0;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

/** Counts and checks bytes as they leave the inflater. */
class GuardedOutput extends Transform {
  bytes = 0;
  crc = 0;
  constructor(
    private readonly max: number,
    private readonly label: string,
    private readonly onBytes?: (n: number) => void
  ) {
    super();
  }
  override _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback) {
    this.bytes += chunk.length;
    if (this.bytes > this.max) {
      cb(new ZipRejectedError(`${this.label} unpacks to more than its declared size.`));
      return;
    }
    this.crc = crc32Update(this.crc, chunk);
    this.onBytes?.(this.bytes);
    cb(null, chunk);
  }
}

/**
 * Inflate `entry` to `outPath`, never past its declared size, and verify
 * the local header and CRC.
 */
export async function extractZipEntry(
  filePath: string,
  entry: ZipEntry,
  outPath: string,
  opts: { signal?: AbortSignal; onBytes?: (n: number) => void } = {}
) {
  const fd = fs.openSync(filePath, "r");
  let dataStart: number;
  try {
    const loc = readAt(fd, entry.localHeaderOffset, 30);
    if (loc.length < 30 || loc.readUInt32LE(0) !== LOC_SIG) {
      throw new ZipRejectedError(`ZIP entry ${entry.name} is damaged.`);
    }
    const nameLen = loc.readUInt16LE(26);
    const extraLen = loc.readUInt16LE(28);
    const method = loc.readUInt16LE(8);
    const localName = readAt(fd, entry.localHeaderOffset + 30, nameLen).toString(
      entry.flags & 0x800 ? "utf8" : "latin1"
    );
    if (localName !== entry.name || method !== entry.method) {
      throw new ZipRejectedError(`ZIP entry ${entry.name} does not match its directory record.`);
    }
    dataStart = entry.localHeaderOffset + 30 + nameLen + extraLen;
    if (dataStart + entry.compressedSize > fs.fstatSync(fd).size) {
      throw new ZipRejectedError(`ZIP entry ${entry.name} runs past the end of the file.`);
    }
  } finally {
    fs.closeSync(fd);
  }
  if (entry.compressedSize === 0) {
    if (entry.uncompressedSize !== 0) {
      throw new ZipRejectedError(`ZIP entry ${entry.name} is damaged.`);
    }
    fs.writeFileSync(outPath, "", { mode: 0o600 });
    return { bytes: 0 };
  }
  const guard = new GuardedOutput(entry.uncompressedSize, entry.name, opts.onBytes);
  const source = fs.createReadStream(filePath, {
    start: dataStart,
    end: dataStart + entry.compressedSize - 1,
    highWaterMark: 1024 * 1024,
  });
  const out = fs.createWriteStream(outPath, { mode: 0o600 });
  const stages =
    entry.method === 8
      ? [source, zlib.createInflateRaw(), guard, out]
      : [source, guard, out];
  try {
    await (pipeline as (...args: unknown[]) => Promise<void>)(...stages, {
      signal: opts.signal,
    });
  } catch (err) {
    fs.rmSync(outPath, { force: true });
    if ((err as Error).name === "AbortError") throw err;
    if (err instanceof ZipRejectedError) throw err;
    throw new ZipRejectedError(
      `Could not unpack ${entry.name}: ${(err as Error).message}`
    );
  }
  if (guard.bytes !== entry.uncompressedSize || (guard.crc >>> 0) !== entry.crc32) {
    fs.rmSync(outPath, { force: true });
    throw new ZipRejectedError(`${entry.name} failed its ZIP checksum.`);
  }
  return { bytes: guard.bytes };
}
