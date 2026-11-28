import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  headers: vi.fn(),
  after: vi.fn<(cb: () => Promise<void>) => void>(),
  isPersistenceActive: vi.fn(() => true),
  preparePgRequest: vi.fn(),
  flushPersistence: vi.fn(async () => undefined),
  requestStarted: vi.fn(),
  requestFinished: vi.fn(),
  evictIdleSqlSot: vi.fn(),
  ensureSqlSotHydrated: vi.fn(async () => undefined),
  hasPendingPersistence: vi.fn(() => true),
  pendingLiveUserWrite: vi.fn(() => false),
}));

vi.mock("next/headers", () => ({
  headers: () => mocks.headers(),
}));
vi.mock("next/server", () => ({
  after: (cb: () => Promise<void>) => mocks.after(cb),
}));
vi.mock("@/lib/persistence/state", () => ({
  isPersistenceActive: () => mocks.isPersistenceActive(),
}));
vi.mock("@/lib/persistence/sync", () => ({
  preparePgRequest: (...args: unknown[]) =>
    mocks.preparePgRequest(...(args as [])),
  flushPersistence: (...args: unknown[]) =>
    mocks.flushPersistence(...(args as [])),
  requestStarted: () => mocks.requestStarted(),
  requestFinished: () => mocks.requestFinished(),
  evictIdleSqlSot: () => mocks.evictIdleSqlSot(),
  ensureSqlSotHydrated: () => mocks.ensureSqlSotHydrated(),
  hasPendingPersistence: () => mocks.hasPendingPersistence(),
  pendingLiveUserWrite: () => mocks.pendingLiveUserWrite(),
}));

import { trackRequestForPersistence } from "@/lib/persistence/request";

describe("trackRequestForPersistence", () => {
  beforeEach(() => {
    mocks.headers.mockReset();
    mocks.after.mockReset();
    mocks.isPersistenceActive.mockReset();
    mocks.isPersistenceActive.mockReturnValue(true);
    mocks.preparePgRequest.mockReset();
    mocks.flushPersistence.mockReset();
    mocks.flushPersistence.mockResolvedValue(undefined);
    mocks.requestStarted.mockReset();
    mocks.requestFinished.mockReset();
    mocks.evictIdleSqlSot.mockReset();
    mocks.ensureSqlSotHydrated.mockReset();
    mocks.hasPendingPersistence.mockReset();
    mocks.hasPendingPersistence.mockReturnValue(true);
    mocks.pendingLiveUserWrite.mockReset();
    mocks.pendingLiveUserWrite.mockReturnValue(false);
    mocks.headers.mockResolvedValue(
      new Headers({
        "x-client-ip": "127.0.0.1",
        "x-client-user-agent": "vitest",
        "x-request-id": "req-1",
      })
    );
  });

  it("does not await preparePgRequest on RSC / session reads", async () => {
    await trackRequestForPersistence({
      sub: "u1",
      email: "d3serv@outlook.com",
      full_name: "D3serv Admin",
      org_id: "org",
      role_id: "r1",
      role_name: "Admin",
      status: "active",
      mfa_required: false,
      mfa_ok: true,
      sid: "sid-1",
      iat: 1,
      exp: 2,
    });
    expect(mocks.preparePgRequest).not.toHaveBeenCalled();
    expect(mocks.requestStarted).toHaveBeenCalledTimes(1);
    expect(mocks.flushPersistence).not.toHaveBeenCalled();
    expect(mocks.after).toHaveBeenCalledTimes(1);
    const afterCb = mocks.after.mock.calls[0]?.[0];
    expect(afterCb).toBeTypeOf("function");
    await afterCb!();
    expect(mocks.requestFinished).toHaveBeenCalledTimes(1);
    expect(mocks.flushPersistence).toHaveBeenCalledTimes(1);
    expect(mocks.flushPersistence).toHaveBeenCalledWith(
      expect.objectContaining({ actor_id: "u1" }),
      { live: false }
    );
    expect(mocks.evictIdleSqlSot).toHaveBeenCalledTimes(1);
  });

  it("does not flush on idle GET when nothing was saved", async () => {
    mocks.hasPendingPersistence.mockReturnValue(false);
    await trackRequestForPersistence({
      sub: "u1",
      email: "d3serv@outlook.com",
      full_name: "D3serv Admin",
      org_id: "org",
      role_id: "r1",
      role_name: "Admin",
      status: "active",
      mfa_required: false,
      mfa_ok: true,
      sid: "sid-1",
      iat: 1,
      exp: 2,
    });
    const afterCb = mocks.after.mock.calls[0]?.[0];
    await afterCb!();
    expect(mocks.flushPersistence).not.toHaveBeenCalled();
    expect(mocks.evictIdleSqlSot).toHaveBeenCalledTimes(1);
  });

  it("after() publishes live when the request saved a module write", async () => {
    mocks.pendingLiveUserWrite.mockReturnValue(true);
    await trackRequestForPersistence({
      sub: "u1",
      email: "d3serv@outlook.com",
      full_name: "D3serv Admin",
      org_id: "org",
      role_id: "r1",
      role_name: "Admin",
      status: "active",
      mfa_required: false,
      mfa_ok: true,
      sid: "sid-1",
      iat: 1,
      exp: 2,
    });
    const afterCb = mocks.after.mock.calls[0]?.[0];
    await afterCb!();
    expect(mocks.flushPersistence).toHaveBeenCalledWith(
      expect.objectContaining({ actor_id: "u1" }),
      { live: true }
    );
  });
});
