import { describe, expect, it } from "vitest";

import { DEMO_PROJECT_ID, ensureDemoFidicContract, ensureDemoSeed } from "@/lib/demo/seed";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { ensureBudgetLedger } from "@/modules/budget/ledger";
import { createProjectFromWizard } from "@/modules/projects/store";
import { buildProjectReport } from "@/modules/reports/build";
import { CHANGELOG, compareVersions } from "@/lib/changelog";
import {
  coverageGaps,
  csvTablesFor,
  includedBlocks,
  includedSections,
  RELEASE_REPORTING,
  RELEASE_REPORTING_FROM,
  REPORT_COVERAGE,
} from "@/modules/reports/coverage";
import { REPORT_CSV_TABLES, reportTableCsv } from "@/modules/reports/csv";

const period = { from: "2026-11-16", to: "2026-11-22" };
const now = new Date("2026-11-25T12:00:00Z");

describe("report coverage map", () => {
  it("maps every project-scoped live table or lists it as deferred", () => {
    expect(coverageGaps()).toEqual([]);
  });

  it("says what the report shows for every release, or why it shows nothing", () => {
    const listed = new Set(RELEASE_REPORTING.map((r) => r.version));
    const due = CHANGELOG.map((e) => e.version).filter(
      (v) => compareVersions(v, RELEASE_REPORTING_FROM) >= 0
    );
    for (const v of due) {
      expect(
        listed.has(v),
        `add ${v} to RELEASE_REPORTING in src/modules/reports/coverage.ts: which report blocks show the new feature (and add them), or why it does not belong in a project report`
      ).toBe(true);
    }
  });

  it("keeps the release register tidy", () => {
    const versions = RELEASE_REPORTING.map((r) => r.version);
    expect(new Set(versions).size).toBe(versions.length);
    const known = new Set(CHANGELOG.map((e) => e.version));
    const blocks = new Set(REPORT_COVERAGE.map((r) => r.block));
    for (const r of RELEASE_REPORTING) {
      expect(known.has(r.version), `${r.version} has no What's new entry`).toBe(true);
      if ("blocks" in r) {
        expect(r.blocks.length, r.version).toBeGreaterThan(0);
        for (const b of r.blocks) expect(blocks.has(b), `${r.version}: ${b}`).toBe(true);
        expect(r.shows.trim().length, r.version).toBeGreaterThan(10);
      } else {
        expect(r.notReported.trim().length, r.version).toBeGreaterThan(10);
      }
    }
  });

  it("offers a CSV export for every CSV table the picker can list", () => {
    const empty = buildProjectReport({
      projectId: createProjectFromWizard({
        org_id: DEMO_ORG_ID,
        code: "CSV-ALL",
        name: "CSV tables",
        creator: { id: "u1", name: "Tester" },
      }).project.id,
      period,
      generatedBy: "Tester",
      now,
    });
    for (const t of REPORT_CSV_TABLES) {
      expect(reportTableCsv(empty, t), t).toBeTypeOf("string");
    }
  });

  it("fills FIDIC registers from live tables on the demo project", () => {
    ensureDemoSeed();
    ensureDemoFidicContract();
    ensureBudgetLedger();
    const d = buildProjectReport({ projectId: DEMO_PROJECT_ID, period, generatedBy: "Tester", now });
    expect(d.version).toBe(3);
    expect(d.contract?.statements?.length).toBeGreaterThan(0);
    expect(d.contract?.certificates?.length).toBeGreaterThan(0);
    expect(d.contract?.variations?.length).toBeGreaterThan(0);
    expect(d.contract?.eot?.length).toBeGreaterThan(0);
    expect(d.contract?.securities?.length).toBeGreaterThan(0);
    expect(d.contract?.claims?.length).toBeGreaterThan(0);
    const blocks = includedBlocks(d);
    for (const id of [
      "contract.summary",
      "contract.payments",
      "contract.ipc",
      "contract.variations",
      "contract.eot",
      "contract.securities",
      "contract.claims",
      "schedule",
      "cost",
      "procurement",
    ] as const) {
      expect(blocks).toContain(id);
    }
    expect(reportTableCsv(d, "statements")).toMatch(/STM-/);
    expect(reportTableCsv(d, "claims")).toMatch(/CLM-001/);
    expect(csvTablesFor(d).map((t) => t.key)).toEqual(
      expect.arrayContaining(["statements", "certificates", "variations", "eot", "securities", "claims"])
    );
  });

  it("omits empty sections on a blank project", () => {
    const { project: p } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      code: "EMPTY-COV",
      name: "Empty coverage",
      creator: { id: "u1", name: "Tester" },
    });
    const d = buildProjectReport({ projectId: p.id, period, generatedBy: "Tester", now });
    expect(includedSections(d)).toEqual(["cover", "assessment", "signoff"]);
    expect(includedBlocks(d)).toEqual(["cover", "assessment", "signoff"]);
    expect(csvTablesFor(d)).toEqual([]);
  });

  it("omits FIDIC blocks when the project has no contract", () => {
    const { project: p } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      code: "NO-FIDIC",
      name: "No contract",
      creator: { id: "u1", name: "Tester" },
    });
    const d = buildProjectReport({ projectId: p.id, period, generatedBy: "Tester", now });
    expect(d.contract).toBeNull();
    expect(includedBlocks(d).some((b) => b.startsWith("contract."))).toBe(false);
  });
});
