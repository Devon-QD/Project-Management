import { beforeEach, describe, expect, it } from "vitest";

import {
  DEFAULT_LOCAL_PASSWORD,
  getLocalUser,
  hashPassword,
  listLocalUsers,
  saveLocalUser,
} from "@/lib/auth/local-users";
import {
  resetUserPasswordToDefault,
  setUserPassword,
  updateUserFullName,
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
    expect(getLocalUser("viewer@pm-tu.local")?.password_hash).toBe(
      hashPassword("CustomPass123!")
    );
  });

  it("resets to the local default password", () => {
    const viewer = listLocalUsers().find((u) => u.email === "viewer@pm-tu.local")!;
    setUserPassword(viewer.id, "CustomPass123!");
    const res = resetUserPasswordToDefault(viewer.id);
    expect(res).toMatchObject({ ok: true });
    expect(getLocalUser("viewer@pm-tu.local")?.password_hash).toBe(
      hashPassword(DEFAULT_LOCAL_PASSWORD)
    );
  });
});
