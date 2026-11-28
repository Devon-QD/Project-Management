import { describe, expect, it } from "vitest";

import {
  buildProcurementHubCards,
  compareHubCards,
  projectProcurementPct,
} from "@/modules/procurement/packages/hub";
import type { ProcurementPackage } from "@/modules/procurement/packages/store";
import type { Project } from "@/modules/projects/store";
import type { StepStatus } from "@/modules/procurement/packages/phases";

function project(
  overrides: Partial<Project> & Pick<Project, "id" | "code" | "name">
): Project {
  return {
    org_id: "org",
    description: "",
    status: "active",
    client_company_id: null,
    template_id: null,
    start_date: null,
    end_date: null,
    health: "green",
    procurement_enabled: true,
    custom_fields: {},
    created_by: "u1",
    version: 1,
    deleted_at: null,
    procurement_hub_archived_at: null,
    ...overrides,
  };
}

function pkg(
  projectId: string,
  statuses: StepStatus[]
): ProcurementPackage {
  const now = "2026-11-25T00:00:00.000Z";
  return {
    id: `pkg-${projectId}-${statuses.join("-")}`,
    org_id: "org",
    project_id: projectId,
    title: "pkg",
    method: "RFQ",
    status: "active",
    task_id: null,
    cost_code_id: null,
    steps: statuses.map((status, i) => ({
      key: `s${i}`,
      phase_id: "A",
      status,
      planned_working_days: 1,
      planned_start: null,
      planned_end: null,
      notes: "",
    })),
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };
}

describe("projectProcurementPct", () => {
  it("rolls up every package step (done=1, in progress=0.5)", () => {
    expect(
      projectProcurementPct([
        pkg("p", ["done", "in_progress"]),
        pkg("p", ["not_started", "done"]),
      ])
    ).toBe(63);
  });
});

describe("compareHubCards", () => {
  it("lists incomplete first, then lower percent, then code", () => {
    const rows = [
      { complete: true, pct: 100, code: "AAA" },
      { complete: false, pct: 80, code: "ZZZ" },
      { complete: false, pct: 10, code: "BBB" },
      { complete: false, pct: 10, code: "AAA" },
    ];
    expect([...rows].sort(compareHubCards).map((r) => `${r.code}:${r.pct}`)).toEqual([
      "AAA:10",
      "BBB:10",
      "ZZZ:80",
      "AAA:100",
    ]);
  });
});

describe("buildProcurementHubCards", () => {
  const incomplete = project({ id: "inc", code: "INC-01", name: "Open" });
  const done = project({ id: "done", code: "DONE-01", name: "Finished" });
  const archived = project({
    id: "arc",
    code: "ARC-01",
    name: "Archived",
    procurement_hub_archived_at: "2026-11-25T00:00:00.000Z",
  });
  const disabled = project({
    id: "off",
    code: "OFF-01",
    name: "Module off",
    procurement_enabled: false,
  });
  const empty = project({ id: "empty", code: "EMPTY-01", name: "No packages" });

  const packages = [
    pkg("inc", ["done", "not_started"]),
    pkg("done", ["done", "na"]),
    pkg("arc", ["done"]),
    pkg("off", ["in_progress"]),
  ];

  it("shows percent, skips archived / disabled / empty, incomplete first", () => {
    const cards = buildProcurementHubCards({
      projects: [done, archived, empty, disabled, incomplete],
      packages,
    });
    expect(cards.map((c) => c.code)).toEqual(["INC-01", "DONE-01"]);
    expect(cards[0]).toMatchObject({ pct: 50, complete: false, packageCount: 1 });
    expect(cards[1]).toMatchObject({ pct: 100, complete: true });
  });

  it("keeps archived project packages in the source data", () => {
    const cards = buildProcurementHubCards({
      projects: [archived],
      packages,
    });
    expect(cards).toEqual([]);
    expect(packages.filter((p) => p.project_id === "arc")).toHaveLength(1);
  });
});
