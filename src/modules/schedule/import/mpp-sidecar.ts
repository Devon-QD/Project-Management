import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { MpxjConvertFormat } from "@/modules/schedule/import/types";

/**
 * MPXJ-readable binaries → MSPDI XML (or XER/PMXML on export), then the
 * existing XML parser / wizard. Never a second task mapper.
 *
 * Convert QA 26/11/2026 America/Port_of_Spain (MPP); extended 28/11/2026 for
 * MPX + optional --format xer|pmxml (MPXJ 16.11 UniversalProjectWriter).
 * - Pinned `vendor/mpxj-convert.jar` (MPXJ 16.11.0, Main-Class `pmtu.MppConvert`)
 * - `java -jar vendor/mpxj-convert.jar --in fixtures/schedule/mpp9task.mpp --out …xml`
 * - `java -jar … --in fixtures/schedule/sample.mpx --out …xml`
 * `ready` is javaOk && jarOk only after that QA (was hard-false before).
 *
 * P6 choice: keep Node `p6-xer` / `p6-xml` parsers for import. They work without
 * JRE and already ship; MPXJ is used for formats that Node rejects today.
 */

export const MPXJ_JAR_REL = path.join("vendor", "mpxj-convert.jar");
export const MPP_FIXTURE_REL = path.join("fixtures", "schedule", "mpp9task.mpp");
export const MPX_FIXTURE_REL = path.join("fixtures", "schedule", "sample.mpx");

/** Convert QA passed; keep false if that convert is not re-run. */
const MPP_CONVERT_QA_PASSED = true;

export type MpxjOutFormat = "mspdi" | "xer" | "pmxml";

/** vendor/mpxj-convert.jar is compiled with maven.compiler.release 21. */
export const MPXJ_MIN_JAVA = 21;

const JAVA_CANDIDATES = [
  process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, "bin", "java") : "",
  "/opt/java/openjdk/bin/java",
  "/usr/lib/jvm/default-java/bin/java",
  "/opt/homebrew/opt/openjdk/bin/java",
  "/opt/homebrew/bin/java",
  "java",
].filter(Boolean);

export type MppSidecarStatus = {
  javaOk: boolean;
  jarOk: boolean;
  ready: boolean;
  javaDetail: string;
  javaBin: string | null;
  jarPath: string;
};

function javaDetailFrom(result: ReturnType<typeof spawnSync>) {
  const text = `${result.stderr || ""}${result.stdout || ""}${result.error?.message || ""}`;
  return text.trim().split("\n")[0]?.slice(0, 240) || "java not runnable";
}

/** `openjdk version "17.0.2"` → 17, `java version "1.8.0_x"` → 8. */
export function javaMajorVersion(versionLine: string): number | null {
  const m = versionLine.match(/version "(\d+)(?:\.(\d+))?/);
  if (!m) return null;
  const first = Number(m[1]);
  return first === 1 && m[2] ? Number(m[2]) : first;
}

function probeJava(bin: string): { ok: boolean; detail: string } {
  try {
    if (bin !== "java" && !fs.existsSync(bin)) {
      return { ok: false, detail: `java not found at ${bin}` };
    }
    const result = spawnSync(bin, ["-version"], { encoding: "utf8", timeout: 8000 });
    const detail = javaDetailFrom(result);
    if (result.status !== 0 || /unable to locate a java runtime/i.test(detail)) {
      return { ok: false, detail };
    }
    // An older JRE starts fine but cannot load the jar (UnsupportedClassVersionError).
    const major = javaMajorVersion(detail);
    if (major != null && major < MPXJ_MIN_JAVA) {
      return {
        ok: false,
        detail: `${detail} — schedule converter needs Java ${MPXJ_MIN_JAVA}+`,
      };
    }
    return { ok: true, detail };
  } catch (err) {
    return { ok: false, detail: (err as Error).message.slice(0, 240) };
  }
}

function resolveJava(): { bin: string | null; ok: boolean; detail: string } {
  let lastDetail = "java not runnable";
  for (const bin of JAVA_CANDIDATES) {
    const probed = probeJava(bin);
    lastDetail = probed.detail;
    if (probed.ok) return { bin, ok: true, detail: probed.detail };
  }
  return { bin: null, ok: false, detail: lastDetail };
}

export function mppSidecarStatus(): MppSidecarStatus {
  const jarPath = path.join(process.cwd(), MPXJ_JAR_REL);
  const jarOk = fs.existsSync(jarPath);
  const java = resolveJava();
  return {
    javaOk: java.ok,
    jarOk,
    ready: MPP_CONVERT_QA_PASSED && java.ok && jarOk,
    javaDetail: java.detail,
    javaBin: java.bin,
    jarPath,
  };
}

export function mppRefuseMessage(kind: MpxjConvertFormat | "export" = "mpp") {
  const s = mppSidecarStatus();
  const label =
    kind === "export"
      ? "MPXJ schedule export"
      : kind === "mpp"
        ? "Native Microsoft Project .mpp"
        : `Schedule format .${kind === "ganttproject" ? "gan" : kind === "asta" ? "pp" : kind === "phoenix" ? "ppx" : kind}`;
  if (s.ready) {
    return (
      `${label} convert failed. ` +
      `Expected: java -jar ${MPXJ_JAR_REL} --in plan --out plan.xml. ` +
      `JRE: ${s.javaDetail}.`
    );
  }
  const javaBit = s.javaOk ? "JRE is present" : `no JRE (${s.javaDetail})`;
  const jarBit = s.jarOk ? `jar at ${s.jarPath}` : `no ${MPXJ_JAR_REL}`;
  return (
    `${label} is not available on this host. ` +
    `A Java MPXJ sidecar (java -jar mpxj-convert.jar --in … --out …) is required; ` +
    `${javaBit}; ${jarBit}. ` +
    `For Microsoft Project use File → Save As → XML (MSPDI), then import that file.`
  );
}

export type ConvertMppResult =
  | { ok: true; xml: string }
  | { ok: false; error: string };

export type ConvertMpxjFileResult =
  | { ok: true; bytes: Buffer }
  | { ok: false; error: string };

function runMpxjConvert(
  inputPath: string,
  outputPath: string,
  format: MpxjOutFormat = "mspdi"
): { ok: true } | { ok: false; error: string } {
  const s = mppSidecarStatus();
  if (!s.ready || !s.javaBin) {
    return { ok: false, error: mppRefuseMessage(format === "mspdi" ? "mpp" : "export") };
  }
  if (!fs.existsSync(inputPath)) {
    return { ok: false, error: `Input not found: ${inputPath}` };
  }
  const args = [
    "-jar",
    s.jarPath,
    "--in",
    inputPath,
    "--out",
    outputPath,
    "--format",
    format,
  ];
  const result = spawnSync(s.javaBin, args, {
    encoding: "utf8",
    timeout: 60_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.status !== 0) {
    const detail = javaDetailFrom(result) || `exit ${result.status}`;
    return {
      ok: false,
      error: `MPXJ convert failed (${detail}). Try File → Save As → XML if the file is encrypted or an unsupported version.`,
    };
  }
  if (!fs.existsSync(outputPath)) {
    return { ok: false, error: "MPXJ convert produced no output." };
  }
  return { ok: true };
}

/** Import path: any MPXJ-readable file → MSPDI XML string. */
export function convertMppToXmlFile(inputPath: string, outputPath: string): ConvertMppResult {
  const ran = runMpxjConvert(inputPath, outputPath, "mspdi");
  if (!ran.ok) return ran;
  const xml = fs.readFileSync(outputPath, "utf8");
  if (!/<Project[\s>]/.test(xml)) {
    return { ok: false, error: "MPXJ convert did not emit Microsoft Project XML." };
  }
  return { ok: true, xml };
}

/**
 * Convert bytes through MPXJ → MSPDI. `inputExt` must match the real format
 * (UniversalProjectReader uses extension + content sniffing).
 */
export function convertMppBytes(
  bytes: Uint8Array,
  inputExt = "mpp"
): ConvertMppResult {
  const ext = (inputExt.replace(/^\./, "") || "mpp").toLowerCase();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmtu-mpxj-"));
  const inputPath = path.join(dir, `plan.${ext}`);
  const outputPath = path.join(dir, "plan.xml");
  try {
    fs.writeFileSync(inputPath, Buffer.from(bytes));
    return convertMppToXmlFile(inputPath, outputPath);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Export helper: MSPDI XML string → XER (or PMXML) via MPXJ. */
export function convertMspdiToFormat(
  mspdiXml: string,
  format: Exclude<MpxjOutFormat, "mspdi">
): ConvertMpxjFileResult {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmtu-mpxj-out-"));
  const inputPath = path.join(dir, "plan.xml");
  const outExt = format === "xer" ? "xer" : "xml";
  const outputPath = path.join(dir, `plan.${outExt}`);
  try {
    fs.writeFileSync(inputPath, mspdiXml, "utf8");
    const ran = runMpxjConvert(inputPath, outputPath, format);
    if (!ran.ok) return ran;
    const bytes = fs.readFileSync(outputPath);
    if (format === "xer" && !/ERMHDR|%T\s+PROJECT/i.test(bytes.toString("utf8").slice(0, 2000))) {
      return { ok: false, error: "MPXJ XER export did not look like a Primavera XER file." };
    }
    return { ok: true, bytes };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Background-job convert (1.27.0): same MPXJ call as runMpxjConvert, but it
 * does not block the worker, the JVM heap is capped, the timeout grows with
 * the file, and cancelling kills the JVM. Output stays on disk for the
 * streaming XML parser.
 */
export async function convertMpxjFileAsync(
  inputPath: string,
  outputPath: string,
  opts: { signal?: AbortSignal; heapMb: number; inputBytes: number }
): Promise<{ ok: true } | { ok: false; error: string; cancelled?: boolean }> {
  const s = mppSidecarStatus();
  if (!s.ready || !s.javaBin) return { ok: false, error: mppRefuseMessage("mpp") };
  // 60 s base plus 3 s per MB, at most 15 minutes.
  const timeoutMs = Math.min(
    15 * 60_000,
    60_000 + Math.ceil(opts.inputBytes / (1024 * 1024)) * 3_000
  );
  return new Promise((resolve) => {
    const child = spawn(
      s.javaBin!,
      [
        `-Xmx${opts.heapMb}m`,
        "-jar",
        s.jarPath,
        "--in",
        inputPath,
        "--out",
        outputPath,
        "--format",
        "mspdi",
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    let tail = "";
    const keep = (b: Buffer) => {
      tail = (tail + b.toString("utf8")).slice(-2000);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    let settled = false;
    const finish = (r: { ok: true } | { ok: false; error: string; cancelled?: boolean }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      resolve(r);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({
        ok: false,
        error: `MPXJ convert took longer than ${Math.round(timeoutMs / 1000)} s and was stopped.`,
      });
    }, timeoutMs);
    timer.unref?.();
    const onAbort = () => {
      child.kill("SIGKILL");
      finish({ ok: false, error: "Cancelled", cancelled: true });
    };
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", (err) => finish({ ok: false, error: `MPXJ convert failed (${err.message}).` }));
    child.on("close", (code) => {
      if (code !== 0) {
        const detail = tail.trim().split("\n")[0]?.slice(0, 240) || `exit ${code}`;
        finish({
          ok: false,
          error: /OutOfMemoryError/.test(tail)
            ? `The .mpp file needs more memory than the converter is allowed (${opts.heapMb} MB). Save it as XML in Microsoft Project and import that, or ask an administrator to raise PM_TU_IMPORT_JAVA_HEAP_MB.`
            : `MPXJ convert failed (${detail}). Try File → Save As → XML if the file is encrypted or an unsupported version.`,
        });
        return;
      }
      if (!fs.existsSync(outputPath)) {
        finish({ ok: false, error: "MPXJ convert produced no output." });
        return;
      }
      finish({ ok: true });
    });
  });
}
