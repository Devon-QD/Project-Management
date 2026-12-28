import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { hashPassword } from "@/lib/auth/password";

/**
 * PM_TU_PROVISION=standalone (install/install.sh): an empty database boots
 * with no samples and one Admin, `administrator`, with the password whose
 * hash the installer passed. They must change the password at first sign-in. A database with people
 * (an upgrade) is left alone.
 */

const KEY = Symbol.for("pm-tu.persistence");
const prev = process.env.PM_TU_PROVISION;
const FIRST_PASSWORD = "abcd-efgh-jkmn-2345";

function resetPersist() {
  delete (globalThis as Record<symbol, unknown>)[KEY];
}

async function bootDatabase(snapshot = new Map()) {
  const state = await import("@/lib/persistence/state");
  const g = state.persistGlobal();
  g.hydrationPending = true;
  g.snapshot = snapshot;
  g.initialized = new Set();
  const mode = state.lockDemoSeedMode();
  state.rehydrateContainersFromSnapshot();
  g.hydrationPending = false;
  const users = await import("@/lib/auth/local-users");
  const projects = await import("@/modules/projects/store");
  const { ensureDemoSeed } = await import("@/lib/demo/seed");
  if (state.allowDemoSeed()) ensureDemoSeed();
  const { ensureDefaultAdmin } = await import("@/lib/install/default-admin");
  const result = ensureDefaultAdmin();
  return {
    mode,
    result,
    users: users.listLocalUsers(),
    projects: projects.listProjects(),
  };
}

beforeEach(() => {
  process.env.PM_TU_ADMIN_PASSWORD_HASH = hashPassword(FIRST_PASSWORD);
  vi.resetModules();
  resetPersist();
});

afterEach(() => {
  resetPersist();
  vi.restoreAllMocks();
  delete process.env.PM_TU_ADMIN_PASSWORD_HASH;
  if (prev === undefined) delete process.env.PM_TU_PROVISION;
  else process.env.PM_TU_PROVISION = prev;
});

describe("standalone install: default administrator", () => {
  it("an empty database gets only the administrator, no samples", async () => {
    process.env.PM_TU_PROVISION = "standalone";
    const boot = await bootDatabase();
    expect(boot.mode).toBe("live");
    expect(boot.result.created).toBe(true);
    expect(boot.projects).toEqual([]);
    expect(boot.users.map((u) => u.email)).toEqual([
      "administrator@edgeprojects.local",
    ]);
    const admin = boot.users[0]!;
    expect(admin.role_name).toBe("Admin");
    expect(admin.status).toBe("active");
    expect(admin.must_change_password).toBe(true);
    const { verifyPassword } = await import("@/lib/auth/local-users");
    expect(await verifyPassword(FIRST_PASSWORD, admin.password_hash)).toBe(true);
    // The shared password of 1.52 to 1.55.0 opens nothing.
    expect(await verifyPassword("Password123456", admin.password_hash)).toBe(false);
  });

  it.each([undefined, "", "Password123456"])(
    "makes no account when the installer passed no usable hash (%s)",
    async (hash) => {
      process.env.PM_TU_PROVISION = "standalone";
      if (hash === undefined) delete process.env.PM_TU_ADMIN_PASSWORD_HASH;
      else process.env.PM_TU_ADMIN_PASSWORD_HASH = hash;
      const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const boot = await bootDatabase();
      expect(boot.result.created).toBe(false);
      expect(boot.users).toEqual([]);
      expect(said.mock.calls.flat().join(" ")).toContain("new-customer-admin.mjs");
    }
  );

  it("is created once, even when called again (several workers)", async () => {
    process.env.PM_TU_PROVISION = "standalone";
    await bootDatabase();
    const { ensureDefaultAdmin } = await import("@/lib/install/default-admin");
    expect(ensureDefaultAdmin().created).toBe(false);
    const { listLocalUsers } = await import("@/lib/auth/local-users");
    expect(listLocalUsers()).toHaveLength(1);
  });

  it("an install that already has people is left alone", async () => {
    process.env.PM_TU_PROVISION = "standalone";
    await bootDatabase();
    const users = await import("@/lib/auth/local-users");
    const admin = users.getLocalUser("administrator@edgeprojects.local")!;
    users.saveLocalUser({ ...admin, id: "someone-else", email: "boss@acme.tt" });
    users.deleteLocalUser(admin.id);
    const { ensureDefaultAdmin } = await import("@/lib/install/default-admin");
    expect(ensureDefaultAdmin().created).toBe(false);
    expect(users.listLocalUsers().map((u) => u.email)).toEqual(["boss@acme.tt"]);
  });

  it("without standalone mode nothing is created", async () => {
    process.env.PM_TU_PROVISION = "customer";
    const boot = await bootDatabase();
    expect(boot.result.created).toBe(false);
    expect(boot.users).toEqual([]);
  });

  it("a bare username signs in as <name>@edgeprojects.local", async () => {
    const { loginIdentifierToEmail } = await import("@/lib/install/default-admin");
    expect(loginIdentifierToEmail(" Administrator ")).toBe(
      "administrator@edgeprojects.local"
    );
    expect(loginIdentifierToEmail("Jane@Acme.tt")).toBe("jane@acme.tt");
    expect(loginIdentifierToEmail("")).toBe("");
  });
});
