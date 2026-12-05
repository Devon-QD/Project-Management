import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  BootGuardError,
  bootGuardProblems,
  enforceBootGuard,
} from "@/lib/install/boot-guard";

const LONG_SECRET = "s".repeat(48);

/** Today's office install (docker-compose.production.yml defaults). */
const LIVE_LAN = {
  NEXT_PUBLIC_APP_URL: "http://10.1.1.40:3001",
  PM_TU_REQUIRE_PG: "1",
  PM_TU_TLS: "0",
  AUTH_MODE: "local",
  AUTH_SECRET: "short",
};

/** A hosted customer install set up as S2 intends. */
const CUSTOMER = {
  PM_TU_PROVISION: "customer",
  PM_TU_PUBLIC_URL: "https://acme.example.com",
  PM_TU_TRUST_PROXY: "1",
  PM_TU_REQUIRE_PG: "1",
  AUTH_SECRET: LONG_SECRET,
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("boot guard", () => {
  it("never refuses the plain-http LAN install, whatever its secret or accounts", () => {
    expect(
      bootGuardProblems({
        env: LIVE_LAN,
        users: [{ email: "admin@pm-tu.local", status: "active" }],
      })
    ).toEqual([]);
  });

  it("accepts a correctly set up customer install", () => {
    expect(
      bootGuardProblems({ env: CUSTOMER, users: [{ email: "jane@acme.tt" }] })
    ).toEqual([]);
  });

  it("refuses https with the MFA bypass on", () => {
    const withBypass = bootGuardProblems({
      env: { ...CUSTOMER, PM_TU_LOCAL_MFA_BYPASS: "1" },
    });
    expect(withBypass).toHaveLength(1);
    expect(withBypass[0]).toMatch(/MFA bypass/);
    // Without PM_TU_REQUIRE_PG=1 the fixed QA code is accepted too.
    const noRequirePg = bootGuardProblems({
      env: { NEXT_PUBLIC_APP_URL: "https://pm.example.com", AUTH_SECRET: LONG_SECRET },
    });
    expect(noRequirePg.join(" ")).toMatch(/MFA bypass/);
  });

  it("refuses a short or missing AUTH_SECRET once internet-facing", () => {
    expect(
      bootGuardProblems({ env: { ...CUSTOMER, AUTH_SECRET: "x".repeat(31) } }).join(" ")
    ).toMatch(/AUTH_SECRET must be at least 32/);
    const { AUTH_SECRET: _drop, ...noSecret } = CUSTOMER;
    void _drop;
    expect(bootGuardProblems({ env: noSecret }).join(" ")).toMatch(/AUTH_SECRET/);
    // An https office install counts as internet-facing too.
    expect(
      bootGuardProblems({
        env: { ...LIVE_LAN, NEXT_PUBLIC_APP_URL: "https://10.1.1.40" },
      }).join(" ")
    ).toMatch(/AUTH_SECRET/);
  });

  it("refuses sample @pm-tu.local accounts on an internet-facing install", () => {
    const problems = bootGuardProblems({
      env: CUSTOMER,
      users: [
        { email: "jane@acme.tt", status: "active" },
        { email: "Admin@PM-TU.local", status: "active" },
        { email: "viewer@pm-tu.local", status: "deactivated" },
      ],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("Admin@PM-TU.local");
    expect(problems[0]).not.toContain("viewer@pm-tu.local");
  });

  it("customer mode needs PM_TU_PUBLIC_URL", () => {
    const { PM_TU_PUBLIC_URL: _drop, ...noUrl } = CUSTOMER;
    void _drop;
    expect(bootGuardProblems({ env: noUrl }).join(" ")).toMatch(/PM_TU_PUBLIC_URL/);
  });

  it("enforceBootGuard throws a BootGuardError naming every problem", () => {
    let caught: unknown = null;
    try {
      enforceBootGuard({
        env: { ...CUSTOMER, AUTH_SECRET: "", PM_TU_LOCAL_MFA_BYPASS: "on" },
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(BootGuardError);
    expect((caught as BootGuardError).name).toBe("BootGuardError");
    expect((caught as BootGuardError).problems).toHaveLength(2);
    expect(() => enforceBootGuard({ env: LIVE_LAN })).not.toThrow();
  });
});
