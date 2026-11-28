import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Native .mpp is OLE. The honest path is Java MPXJ converting .mpp → MSPDI XML,
 * then the existing XML parser / wizard. Never a second task mapper.
 *
 * Convert QA 26/11/2026 America/Port_of_Spain:
 * - Homebrew OpenJDK 27.0.1.1 at `/opt/homebrew/opt/openjdk` (`java -version` ok)
 * - Pinned `vendor/mpxj-convert.jar` (MPXJ 16.11.0, Main-Class `pmtu.MppConvert`)
 * - `java -jar vendor/mpxj-convert.jar --in fixtures/schedule/mpp9task.mpp --out …xml`
 *   wrote MSPDI with Task #1
 * `ready` is javaOk && jarOk only after that QA (was hard-false before).
 */

export const MPXJ_JAR_REL = path.join("vendor", "mpxj-convert.jar");
export const MPP_FIXTURE_REL = path.join("fixtures", "schedule", "mpp9task.mpp");

/** Convert QA passed on this Mac 26/11/2026; keep false if that convert is not re-run. */
const MPP_CONVERT_QA_PASSED = true;

const JAVA_CANDIDATES = [
  process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, "bin", "java") : "",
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

function probeJava(bin: string): { ok: boolean; detail: string } {
  try {
    if (bin !== "java" && !fs.existsSync(bin)) {
      return { ok: false, detail: `java not found at ${bin}` };
    }
    const result = spawnSync(bin, ["-version"], { encoding: "utf8", timeout: 8000 });
    const detail = javaDetailFrom(result);
    const ok = result.status === 0 && !/unable to locate a java runtime/i.test(detail);
    return { ok, detail };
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

export function mppRefuseMessage() {
  const s = mppSidecarStatus();
  if (s.ready) {
    return (
      `Native Microsoft Project .mpp convert failed. ` +
      `Expected: java -jar ${MPXJ_JAR_REL} --in plan.mpp --out plan.xml. ` +
      `JRE: ${s.javaDetail}.`
    );
  }
  const javaBit = s.javaOk ? "JRE is present" : `no JRE (${s.javaDetail})`;
  const jarBit = s.jarOk ? `jar at ${s.jarPath}` : `no ${MPXJ_JAR_REL}`;
  return (
    `Native Microsoft Project .mpp is not available on this host. ` +
    `A Java MPXJ sidecar (java -jar mpxj-convert.jar --in plan.mpp --out plan.xml) is required; ` +
    `${javaBit}; ${jarBit}. ` +
    `In MS Project use File → Save As → XML (MSPDI), then import that file.`
  );
}

export type ConvertMppResult =
  | { ok: true; xml: string }
  | { ok: false; error: string };

export function convertMppToXmlFile(inputPath: string, outputPath: string): ConvertMppResult {
  const s = mppSidecarStatus();
  if (!s.ready || !s.javaBin) {
    return { ok: false, error: mppRefuseMessage() };
  }
  if (!fs.existsSync(inputPath)) {
    return { ok: false, error: `MPP not found: ${inputPath}` };
  }
  const result = spawnSync(
    s.javaBin,
    ["-jar", s.jarPath, "--in", inputPath, "--out", outputPath],
    { encoding: "utf8", timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }
  );
  if (result.status !== 0) {
    const detail = javaDetailFrom(result) || `exit ${result.status}`;
    return {
      ok: false,
      error: `MPP convert failed (${detail}). Try File → Save As → XML if the file is encrypted or an unsupported Project version.`,
    };
  }
  if (!fs.existsSync(outputPath)) {
    return { ok: false, error: "MPP convert produced no XML." };
  }
  const xml = fs.readFileSync(outputPath, "utf8");
  if (!/<Project[\s>]/.test(xml)) {
    return { ok: false, error: "MPP convert did not emit Microsoft Project XML." };
  }
  return { ok: true, xml };
}

export function convertMppBytes(bytes: Uint8Array): ConvertMppResult {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmtu-mpp-"));
  const inputPath = path.join(dir, "plan.mpp");
  const outputPath = path.join(dir, "plan.xml");
  try {
    fs.writeFileSync(inputPath, Buffer.from(bytes));
    return convertMppToXmlFile(inputPath, outputPath);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
