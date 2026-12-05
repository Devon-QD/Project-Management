import { beforeEach, describe, expect, it } from "vitest";

import {
  DEFAULT_LOCAL_PASSWORD,
  getLocalUser,
  hashPassword,
  verifyPasswordSync,
  listLocalUsers,
  saveLocalUser,
} from "@/lib/auth/local-users";
import {
  createUser,
  deleteUser,
  inviteUser,
  resetUserPasswordToDefault,
  setUserPassword,
  updateUserFullName,
  updateUserRole,
} from "@/modules/users/store";

describe("admin user name + password store", () => {
  beforeEach(() => {
    const viewer = listLocalUsers().find((u) => u.email === "viewer@pm-tu.local");
    if (!viewer) throw new Error("missing viewer seed");
    viewer.full_name = "Vince Viewer";
    viewer.password_hash = hashPassword(DEFAULT_LOCAL_PASSWORD);
    saveLocalUser(viewer);
  });

  it("updates full name", () => {
    const viewer = listLocalUsers().find((u) => u.email === "viewer@pm-tu.local")!;
    const res = updateUserFullName(viewer.id, "  Vince Updated  ");
    expect(res).toMatchObject({
      ok: true,
      user: { full_name: "Vince Updated" },
    });
    expect(getLocalUser("viewer@pm-tu.local")?.full_name).toBe("Vince Updated");
  });

  it("rejects blank names", () => {
    const viewer = listLocalUsers().find((u) => u.email === "viewer@pm-tu.local")!;
    expect(updateUserFullName(viewer.id, "   ")).toEqual({
      error: "Name is required",
    });
  });

  it("sets a custom password", () => {
    const viewer = listLocalUsers().find((u) => u.email === "viewer@pm-tu.local")!;
    const res = setUserPassword(viewer.id, "CustomPass123!");
    expect(res).toMatchObject({ ok: true });
    expect(verifyPasswordSync("CustomPass123!", getLocalUser("viewer@pm-tu.local")?.password_hash)).toBe(true);
  });

  it("resets to the local default password", () => {
    const viewer = listLocalUsers().find((u) => u.email === "viewer@pm-tu.local")!;
    setUserPassword(viewer.id, "CustomPass123!");
    const res = resetUserPasswordToDefault(viewer.id);
    expect(res).toMatchObject({ ok: true });
    expect(verifyPasswordSync(DEFAULT_LOCAL_PASSWORD, getLocalUser("viewer@pm-tu.local")?.password_hash)).toBe(true);
  });
});

describe("admin create user with password", () => {
  it("creates an active user with a custom password (no default)", () => {
    const email = `created-${crypto.randomUUID().slice(0, 8)}@pm-tu.local`;
    const res = createUser({
      email,
      full_name: "Created Person",
      role_name: "Viewer",
      password: "CustomCreate12!",
    });
    expect("error" in res).toBe(false);
    if ("error" in res) throw new Error(res.error);
    expect(res).toMatchObject({
      email,
      full_name: "Created Person",
      role_name: "Viewer",
      status: "active",
    });
    expect(verifyPasswordSync("CustomCreate12!", res.password_hash)).toBe(true);
    expect(verifyPasswordSync(DEFAULT_LOCAL_PASSWORD, res.password_hash)).toBe(false);
    expect(verifyPasswordSync("CustomCreate12!", getLocalUser(email)?.password_hash)).toBe(true);
  });

  it("rejects a password shorter than policy min length", () => {
    const email = `short-${crypto.randomUUID().slice(0, 8)}@pm-tu.local`;
    expect(
      createUser({
        email,
        full_name: "Short Pass",
        role_name: "Viewer",
        password: "Password1",
      })
    ).toEqual({ error: "Password must be at least 12 characters." });
    expect(getLocalUser(email)).toBeNull();
  });

  it("rejects a duplicate email", () => {
    const email = `dup-${crypto.randomUUID().slice(0, 8)}@pm-tu.local`;
    const first = createUser({
      email,
      full_name: "First",
      role_name: "Viewer",
      password: "CustomCreate12!",
    });
    expect("error" in first).toBe(false);
    expect(
      createUser({
        email,
        full_name: "Second",
        role_name: "Viewer",
        password: "CustomCreate12!",
      })
    ).toEqual({ error: "User already exists" });
  });

  it("invite never uses the shared default password (1.26.0: emailed link instead)", () => {
    const email = `invite-${crypto.randomUUID().slice(0, 8)}@pm-tu.local`;
    const res = inviteUser({
      email,
      full_name: "Invited Person",
      role_name: "Site Staff",
    });
    expect("error" in res).toBe(false);
    if ("error" in res) throw new Error(res.error);
    expect(verifyPasswordSync(DEFAULT_LOCAL_PASSWORD, res.password_hash)).toBe(false);
    expect(res.must_change_password).toBe(false);
    // Active, so an Admin can add them to project teams before they accept.
    expect(res.status).toBe("active");
  });
});

describe("admin delete user", () => {
  const actorId = "00000000-0000-4000-8000-000000000105"; // d3serv

  it("removes a created user when FKs allow it", () => {
    const email = `del-${crypto.randomUUID().slice(0, 8)}@pm-tu.local`;
    const created = createUser({
      email,
      full_name: "Delete Me",
      role_name: "Viewer",
      password: "CustomCreate12!",
    });
    expect("error" in created).toBe(false);
    if ("error" in created) throw new Error(created.error);
    const res = deleteUser(created.id, actorId);
    expect(res).toMatchObject({ ok: true, mode: "deleted" });
    expect(getLocalUser(email)).toBeNull();
  });

  it("soft-deactivates when blocking FKs require it", () => {
    const email = `fk-${crypto.randomUUID().slice(0, 8)}@pm-tu.local`;
    const created = createUser({
      email,
      full_name: "FK Person",
      role_name: "Viewer",
      password: "CustomCreate12!",
    });
    expect("error" in created).toBe(false);
    if ("error" in created) throw new Error(created.error);
    const res = deleteUser(created.id, actorId, { blockingRefs: true });
    expect(res).toMatchObject({ ok: true, mode: "deactivated" });
    expect(getLocalUser(email)?.status).toBe("deactivated");
  });

  it("refuses the signed-in account", () => {
    expect(deleteUser(actorId, actorId)).toEqual({
      error: "You cannot delete the signed-in account.",
    });
    expect(getLocalUser("d3serv@outlook.com")?.id).toBe(actorId);
  });

  it("refuses demoting the last admin", () => {
    const admins = listLocalUsers().filter((u) => u.role_name === "Admin");
    const extras = admins.filter((u) => u.id !== actorId);
    try {
      for (const extra of extras) updateUserRole(extra.id, "Viewer");
      expect(updateUserRole(actorId, "Viewer")).toEqual({
        error: "Cannot remove the last admin role.",
      });
      expect(getLocalUser("d3serv@outlook.com")?.role_name).toBe("Admin");
    } finally {
      for (const extra of extras) updateUserRole(extra.id, "Admin");
    }
  });

  it("refuses the last admin", () => {
    const admins = listLocalUsers().filter((u) => u.role_name === "Admin");
    const extras = admins.filter((u) => u.id !== actorId);
    try {
      for (const extra of extras) updateUserRole(extra.id, "Viewer");
      const last = listLocalUsers().find((u) => u.id === actorId)!;
      const viewer = listLocalUsers().find((u) => u.role_name === "Viewer")!;
      expect(last.role_name).toBe("Admin");
      expect(deleteUser(last.id, viewer.id)).toEqual({
        error: "Cannot delete the last admin.",
      });
      expect(getLocalUser("d3serv@outlook.com")?.role_name).toBe("Admin");
    } finally {
      for (const extra of extras) updateUserRole(extra.id, "Admin");
    }
  });
});
