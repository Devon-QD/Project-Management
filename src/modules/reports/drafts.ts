import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { PreparedProjectReport } from "@/modules/reports/runner";

const DIR = path.join(os.tmpdir(), "pm-tu-report-drafts");
const TTL_MS = 15 * 60 * 1000;
const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fileFor(token: string) {
  if (!TOKEN.test(token)) throw new Error("invalid draft token");
  return path.join(DIR, `${token}.json`);
}

function sweep() {
  if (!fs.existsSync(DIR)) return;
  const now = Date.now();
  for (const name of fs.readdirSync(DIR)) {
    const p = path.join(DIR, name);
    try {
      if (now - fs.statSync(p).mtimeMs > TTL_MS) fs.unlinkSync(p);
    } catch {
      /* leftover */
    }
  }
}

export function writeReportDraft(draft: PreparedProjectReport): string {
  sweep();
  fs.mkdirSync(DIR, { recursive: true });
  const token = randomUUID();
  fs.writeFileSync(fileFor(token), JSON.stringify(draft), "utf8");
  return token;
}

export function readReportDraft(token: string): PreparedProjectReport | null {
  try {
    return JSON.parse(fs.readFileSync(fileFor(token), "utf8")) as PreparedProjectReport;
  } catch {
    return null;
  }
}

export function discardReportDraft(token: string) {
  try {
    fs.unlinkSync(fileFor(token));
  } catch {
    /* already gone */
  }
}
