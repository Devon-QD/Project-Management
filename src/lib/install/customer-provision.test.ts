import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PM_TU_PROVISION=customer: an empty database boots with no sample people
 * or projects. Simulates bootPersistence on an empty DB (snapshot loaded,
 * nothing initialised), then loads the stores the way boot.ts does.
 */

const KEY = Symbol.for("pm-tu.persistence");
const prev = process.env.PM_TU_PROVISION;

function resetPersist() {
  delete (globalThis as Record<symbol, unknown>)[KEY];
}

async function bootEmptyDatabase() {
  const state = await import("@/lib/persistence/state");
  const g = state.persistGlobal();
  g.hydrationPending = true;
  g.snapshot = new Map();
  g.initialized = new Set();
  const mode = state.lockDemoSeedMode();
  state.rehydrateContainersFromSnapshot();
  g.hydrationPending = false;
  const users = await import("@/lib/auth/local-users");
  const projects = await import("@/modules/projects/store");
  const { ensureDemoSeed } = await import("@/lib/demo/seed");
  if (state.allowDemoSeed()) ensureDemoSeed();
  return {
    mode,
    users: users.listLocalUsers(),
    projects: projects.listProjects(),
    allowDemoSeed: state.allowDemoSeed(),
  };
}

beforeEach(() => {
  vi.resetModules();
  resetPersist();
});

afterEach(() => {
  resetPersist();
  if (prev === undefined) delete process.env.PM_TU_PROVISION;
  else process.env.PM_TU_PROVISION = prev;
});

describe("customer provisioning mode", () => {
  it("an empty database in customer mode boots with no demo users or projects", async () => {
    process.env.PM_TU_PROVISION = "customer";
    const boot = await bootEmptyDatabase();
    expect(boot.mode).toBe("live");
    expect(boot.allowDemoSeed).toBe(false);
    expect(boot.users).toEqual([]);
    expect(boot.users.some((u) => u.email.endsWith("@pm-tu.local"))).toBe(false);
    expect(boot.projects).toEqual([]);
  });

  it("without customer mode the same empty database still gets the samples (unchanged)", async () => {
    delete process.env.PM_TU_PROVISION;
    const boot = await bootEmptyDatabase();
    expect(boot.mode).toBe("first-empty");
    expect(boot.users.some((u) => u.email === "admin@pm-tu.local")).toBe(true);
    expect(boot.projects.length).toBeGreaterThan(0);
  });

  it("customer mode denies demo seeding even before the snapshot loads", async () => {
    process.env.PM_TU_PROVISION = "customer";
    const state = await import("@/lib/persistence/state");
    expect(state.allowDemoSeed()).toBe(false);
    expect(state.skipDemoSeed("demo.projects")).toBe(true);
  });
});
