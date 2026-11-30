import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function resetPersist() {
  const g = globalThis as Record<symbol, unknown>;
  delete g[Symbol.for("pm-tu.persistence")];
}

const prevRequirePg = process.env.PM_TU_REQUIRE_PG;

beforeEach(() => {
  resetPersist();
  vi.resetModules();
});

afterEach(() => {
  resetPersist();
  if (prevRequirePg === undefined) delete process.env.PM_TU_REQUIRE_PG;
  else process.env.PM_TU_REQUIRE_PG = prevRequirePg;
});

describe("LOCAL_USERS seeding", () => {
  it("seeds sample accounts when demo seed is allowed (tests / first-empty)", async () => {
    const { listLocalUsers } = await import("@/lib/auth/local-users");
    const emails = listLocalUsers().map((u) => u.email);
    expect(emails).toContain("admin@pm-tu.local");
    expect(emails).toContain("pm@pm-tu.local");
  });

  it("does not insert sample accounts while a live DB is hydrating", async () => {
    process.env.PM_TU_REQUIRE_PG = "1";
    const { persistGlobal } = await import("@/lib/persistence/state");
    persistGlobal().hydrationPending = true;
    const { listLocalUsers } = await import("@/lib/auth/local-users");
    expect(
      listLocalUsers().some((u) => u.email.endsWith("@pm-tu.local"))
    ).toBe(false);
  });

  it("does not insert sample accounts on a locked live seed mode", async () => {
    process.env.PM_TU_REQUIRE_PG = "1";
    const { persistGlobal, lockDemoSeedMode } = await import(
      "@/lib/persistence/state"
    );
    const g = persistGlobal();
    g.snapshot = new Map([["projects", [{ id: "p1" }]]]);
    g.initialized = new Set(["projects"]);
    expect(lockDemoSeedMode()).toBe("live");
    const { listLocalUsers } = await import("@/lib/auth/local-users");
    expect(
      listLocalUsers().some((u) => u.email.endsWith("@pm-tu.local"))
    ).toBe(false);
  });
});
