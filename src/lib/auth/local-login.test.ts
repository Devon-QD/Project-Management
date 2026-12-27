import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  preparePgRequest: vi.fn(),
  reloadSqlCollections: vi.fn(),
}));

vi.mock("@/lib/persistence/sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/persistence/sync")>();
  return {
    ...actual,
    preparePgRequest: (...args: unknown[]) => mocks.preparePgRequest(...args),
    reloadSqlCollections: (...args: unknown[]) =>
      mocks.reloadSqlCollections(...args),
  };
});

import {
  authenticateLocalLogin,
  LOGIN_SQL_KEYS,
} from "@/lib/auth/local-login";

describe("authenticateLocalLogin SQL path", () => {
  beforeEach(() => {
    mocks.preparePgRequest.mockReset();
    mocks.reloadSqlCollections.mockReset();
    mocks.preparePgRequest.mockResolvedValue(undefined);
    mocks.reloadSqlCollections.mockResolvedValue(undefined);
  });

  it("reloads users only — never preparePgRequest / full SoT", async () => {
    const result = await authenticateLocalLogin({
      email: "d3serv@outlook.com",
      password: "Password1",
      remember: false,
      ip: "127.0.0.1",
      ua: "vitest",
    });
    expect(result.ok).toBe(true);
    expect(mocks.preparePgRequest).not.toHaveBeenCalled();
    expect(mocks.reloadSqlCollections).toHaveBeenCalledTimes(1);
    expect(mocks.reloadSqlCollections.mock.calls[0]![0]).toEqual(LOGIN_SQL_KEYS);
    expect(LOGIN_SQL_KEYS.has("users")).toBe(true);
    expect(LOGIN_SQL_KEYS.size).toBe(1);
    expect(mocks.reloadSqlCollections.mock.calls[0]![1]).toEqual({ force: true });
  });
});

describe("authenticateLocalLogin by username", () => {
  it("`administrator` signs in as administrator@edgeprojects.local", async () => {
    mocks.reloadSqlCollections.mockResolvedValue(undefined);
    const { saveLocalUser, getLocalUser, deleteLocalUser } = await import(
      "@/lib/auth/local-users"
    );
    const { hashPassword } = await import("@/lib/auth/password");
    const base = getLocalUser("d3serv@outlook.com")!;
    saveLocalUser({
      ...base,
      id: "00000000-0000-4000-8000-0000000001a0",
      email: "administrator@edgeprojects.local",
      password_hash: hashPassword("Password123456"),
      mfa_required: false,
      must_change_password: true,
    });
    const result = await authenticateLocalLogin({
      email: "Administrator",
      password: "Password123456",
      remember: false,
      ip: "127.0.0.1",
      ua: "vitest",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.email).toBe("administrator@edgeprojects.local");
      expect(result.payload.pwd_change).toBe(true);
    }
    deleteLocalUser("00000000-0000-4000-8000-0000000001a0");
  });
});
