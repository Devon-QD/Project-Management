import { afterEach, describe, expect, it } from "vitest";

import {
  allowDemoSeed,
  demoSeedMode,
  isSampleQaProjectCode,
  isSeeded,
  lockDemoSeedMode,
  persistGlobal,
  persistentArray,
  rehydrateContainersFromSnapshot,
  skipDemoSeed,
  skipSampleQaProjectInsert,
} from "@/lib/persistence/state";

function resetPersist() {
  const g = globalThis as Record<symbol, unknown>;
  delete g[Symbol.for("pm-tu.persistence")];
}

const prevRequirePg = process.env.PM_TU_REQUIRE_PG;

afterEach(() => {
  resetPersist();
  if (prevRequirePg === undefined) delete process.env.PM_TU_REQUIRE_PG;
  else process.env.PM_TU_REQUIRE_PG = prevRequirePg;
});

describe("demo seed mode", () => {
  it("allows demo seed in tests when no snapshot is loaded", () => {
    expect(demoSeedMode()).toBe("unset");
    expect(allowDemoSeed()).toBe(true);
    expect(skipDemoSeed("demo.projects")).toBe(false);
  });

  it("does not seed or mark flags while persistence is still booting", () => {
    persistGlobal().hydrationPending = true;
    expect(demoSeedMode()).toBe("unset");
    expect(allowDemoSeed()).toBe(false);
    expect(skipDemoSeed("demo.projects")).toBe(true);
    expect(isSeeded("demo.projects")).toBe(false);
  });

  it("does not use demo init() while persistence is booting", () => {
    const g = persistGlobal();
    g.hydrationPending = true;
    expect(
      persistentArray("budget_lines", () => [{ id: "demo" }])
    ).toEqual([]);
  });

  it("applies stored init() after first-empty lock if boot used empty placeholders", () => {
    const g = persistGlobal();
    g.hydrationPending = true;
    const rows = persistentArray("budget_lines", () => [{ id: "demo" }]);
    expect(rows).toEqual([]);
    g.snapshot = new Map();
    g.initialized = new Set();
    g.hydrationPending = false;
    expect(lockDemoSeedMode()).toBe("first-empty");
    rehydrateContainersFromSnapshot();
    expect(rows).toEqual([{ id: "demo" }]);
    expect(allowDemoSeed()).toBe(true);
    expect(skipDemoSeed("demo.projects")).toBe(false);
  });

  it("replaces boot placeholders with live snapshot rows, not demo init()", () => {
    const g = persistGlobal();
    g.hydrationPending = true;
    const rows = persistentArray("budget_lines", () => [{ id: "demo" }]);
    expect(rows).toEqual([]);
    g.snapshot = new Map([
      ["budget_lines", [{ id: "from-db" }]],
      ["projects", [{ id: "p1" }]],
    ]);
    g.initialized = new Set(["budget_lines", "projects"]);
    expect(lockDemoSeedMode()).toBe("live");
    rehydrateContainersFromSnapshot();
    expect(rows).toEqual([{ id: "from-db" }]);
    expect(allowDemoSeed()).toBe(false);
    expect(skipDemoSeed("demo.projects")).toBe(true);
  });

  it("uses init() only on a first-empty snapshot", () => {
    const g = persistGlobal();
    g.snapshot = new Map();
    g.initialized = new Set();
    expect(lockDemoSeedMode()).toBe("first-empty");
    expect(
      persistentArray("budget_lines", () => [{ id: "demo" }])
    ).toEqual([{ id: "demo" }]);
    expect(allowDemoSeed()).toBe(true);
    expect(skipDemoSeed("demo.projects")).toBe(false);
  });

  it("starts new collections empty when the DB already has live rows", () => {
    const g = persistGlobal();
    g.snapshot = new Map([["projects", [{ id: "p1" }]]]);
    g.initialized = new Set(["projects"]);
    expect(lockDemoSeedMode()).toBe("live");
    expect(
      persistentArray("budget_lines", () => [{ id: "demo" }])
    ).toEqual([]);
    expect(allowDemoSeed()).toBe(false);
    expect(skipDemoSeed("demo.projects")).toBe(true);
  });

  it("loads snapshot rows for collections that are already initialized", () => {
    const g = persistGlobal();
    g.snapshot = new Map([["budget_lines", [{ id: "kept" }]]]);
    g.initialized = new Set(["budget_lines"]);
    lockDemoSeedMode();
    expect(
      persistentArray("budget_lines", () => [{ id: "demo" }])
    ).toEqual([{ id: "kept" }]);
  });

  it("rehydrate replaces pre-boot demo init() with snapshot rows", () => {
    const early = persistentArray("budget_lines", () => [{ id: "demo-init" }]);
    expect(early).toEqual([{ id: "demo-init" }]);
    const g = persistGlobal();
    g.snapshot = new Map([
      ["budget_lines", [{ id: "from-db" }]],
      ["projects", [{ id: "p1" }]],
    ]);
    g.initialized = new Set(["budget_lines", "projects"]);
    expect(lockDemoSeedMode()).toBe("live");
    rehydrateContainersFromSnapshot();
    expect(early).toEqual([{ id: "from-db" }]);
  });

  it("denies seed on live postgres before lockDemoSeedMode (PM_TU_REQUIRE_PG)", () => {
    process.env.PM_TU_REQUIRE_PG = "1";
    expect(demoSeedMode()).toBe("unset");
    expect(allowDemoSeed()).toBe(false);
    expect(skipDemoSeed("demo.projects")).toBe(true);
    expect(isSeeded("demo.projects")).toBe(false);
  });

  it("classifies sample/QA project codes (QSL, QNA, CAP, CMU, DEMO)", () => {
    expect(isSampleQaProjectCode("QSL-KTSWK")).toBe(true);
    expect(isSampleQaProjectCode("QNA-LHGMV")).toBe(true);
    expect(isSampleQaProjectCode("CAP-01")).toBe(true);
    expect(isSampleQaProjectCode("CMU-PR")).toBe(true);
    expect(isSampleQaProjectCode("DEMO")).toBe(true);
    expect(isSampleQaProjectCode("DEMO-1")).toBe(true);
    expect(isSampleQaProjectCode("CHAG-01")).toBe(false);
    expect(isSampleQaProjectCode("PRJ-003")).toBe(false);
    expect(isSampleQaProjectCode("")).toBe(false);
  });

  it("skipSampleQaProjectInsert uses skipDemoSeed: live skips, tests allow", () => {
    expect(skipSampleQaProjectInsert("QSL-TEST")).toBe(false);
    expect(skipSampleQaProjectInsert("CHAG-01")).toBe(false);

    persistGlobal().snapshot = new Map([["projects", [{ id: "p1" }]]]);
    persistGlobal().initialized = new Set(["projects"]);
    expect(lockDemoSeedMode()).toBe("live");
    expect(skipDemoSeed("demo.projects")).toBe(true);
    expect(skipSampleQaProjectInsert("QSL-TEST")).toBe(true);
    expect(skipSampleQaProjectInsert("QNA-LHGMV")).toBe(true);
    expect(skipSampleQaProjectInsert("CAP-X")).toBe(true);
    expect(skipSampleQaProjectInsert("CMU-1")).toBe(true);
    expect(skipSampleQaProjectInsert("DEMO")).toBe(true);
    expect(skipSampleQaProjectInsert("PRJ-003")).toBe(false);
  });
});
