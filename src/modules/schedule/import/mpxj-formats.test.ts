import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { detectImportFormat } from "@/modules/schedule/import/detect";
import {
  convertMspdiToFormat,
  mppSidecarStatus,
} from "@/modules/schedule/import/mpp-sidecar";
import { sampleMspXml } from "@/modules/schedule/import/msp-xml";
import { parseSchedule } from "@/modules/schedule/import/parse";
import { EXPORT_STAYS_IN_PMTU, MPXJ_CONVERT_EXT } from "@/modules/schedule/import/types";

const MPX_FIXTURE = path.join(process.cwd(), "fixtures/schedule/sample.mpx");

describe("MPXJ convert formats", () => {
  it("maps extensions for convert-only formats", () => {
    expect(MPXJ_CONVERT_EXT.mpx).toBe("mpx");
    expect(MPXJ_CONVERT_EXT.mpt).toBe("mpt");
    expect(MPXJ_CONVERT_EXT.pp).toBe("asta");
    expect(MPXJ_CONVERT_EXT.ppx).toBe("phoenix");
    expect(MPXJ_CONVERT_EXT.gan).toBe("ganttproject");
    expect(MPXJ_CONVERT_EXT.planner).toBe("planner");
  });

  it("detects .mpx when the Java sidecar is ready", () => {
    const status = mppSidecarStatus();
    expect(status.ready).toBe(true);
    const bytes = fs.readFileSync(MPX_FIXTURE);
    const res = detectImportFormat("sample.mpx", bytes);
    expect(res).toEqual({ ok: true, format: "mpx" });
  });

  it("detects Asta / Phoenix / GanttProject / Planner extensions", () => {
    const status = mppSidecarStatus();
    expect(status.ready).toBe(true);
    const tiny = new Uint8Array([1, 2, 3, 4]);
    expect(detectImportFormat("plan.pp", tiny)).toEqual({
      ok: true,
      format: "asta",
    });
    expect(detectImportFormat("plan.ppx", tiny)).toEqual({
      ok: true,
      format: "phoenix",
    });
    expect(detectImportFormat("plan.gan", tiny)).toEqual({
      ok: true,
      format: "ganttproject",
    });
    expect(detectImportFormat("plan.planner", tiny)).toEqual({
      ok: true,
      format: "planner",
    });
  });

  it("converts fixture .mpx through MPXJ then the XML parser", () => {
    const bytes = new Uint8Array(fs.readFileSync(MPX_FIXTURE));
    const res = parseSchedule("sample.mpx", bytes);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.format).toBe("mpx");
    expect(res.parsed.tasks.some((t) => /First Task/i.test(t.name))).toBe(true);
    expect(res.parsed.recomputed.some((r) => r.field === "mpxj_mpx")).toBe(
      true
    );
  });

  it("exports MSPDI → XER via MPXJ UniversalProjectWriter", () => {
    const status = mppSidecarStatus();
    expect(status.ready).toBe(true);
    const xml = sampleMspXml("XER");
    const converted = convertMspdiToFormat(xml, "xer");
    expect(converted.ok).toBe(true);
    if (!converted.ok) return;
    const text = converted.bytes.toString("utf8");
    expect(text).toMatch(/ERMHDR|%T\s+PROJECT/i);
    expect(text.length).toBeGreaterThan(40);
  });

  it("documents that native .mpp write is unavailable", () => {
    expect(
      EXPORT_STAYS_IN_PMTU.some((s) => /no MPPWriter/i.test(s))
    ).toBe(true);
    expect(
      EXPORT_STAYS_IN_PMTU.some((s) => /optional XER/i.test(s))
    ).toBe(true);
  });
});

