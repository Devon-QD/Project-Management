import { describe, expect, it } from "vitest";

import {
  isLockoutEnabled,
  sessionCookieOptions,
  sessionCookieSecure,
} from "@/lib/auth/constants";

describe("local lockout", () => {
  it("is on by default even in AUTH_MODE=local", () => {
    const prev = process.env.PM_TU_LOCKOUT;
    delete process.env.PM_TU_LOCKOUT;
    expect(isLockoutEnabled()).toBe(true);
    if (prev === undefined) delete process.env.PM_TU_LOCKOUT;
    else process.env.PM_TU_LOCKOUT = prev;
  });

  it("can be turned off only with PM_TU_LOCKOUT=off", () => {
    const prev = process.env.PM_TU_LOCKOUT;
    process.env.PM_TU_LOCKOUT = "off";
    expect(isLockoutEnabled()).toBe(false);
    if (prev === undefined) delete process.env.PM_TU_LOCKOUT;
    else process.env.PM_TU_LOCKOUT = prev;
  });
});

describe("session cookie Secure flag", () => {
  const keys = ["PM_TU_TLS", "NEXT_PUBLIC_APP_URL", "AUTH_MODE", "NODE_ENV"] as const;

  // Next types NODE_ENV as read-only; tests set it.
  const procEnv = process.env as Record<string, string | undefined>;
  function withEnv(env: Record<string, string | undefined>, fn: () => void) {
    const prev: Record<string, string | undefined> = {};
    for (const k of keys) prev[k] = process.env[k];
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete procEnv[k];
      else procEnv[k] = v;
    }
    try {
      fn();
    } finally {
      for (const k of keys) {
        if (prev[k] === undefined) delete procEnv[k];
        else procEnv[k] = prev[k];
      }
    }
  }

  it("is false for AUTH_MODE=local over HTTP", () => {
    withEnv(
      { PM_TU_TLS: undefined, NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3000", AUTH_MODE: "local" },
      () => expect(sessionCookieSecure()).toBe(false)
    );
  });

  it("is true when PM_TU_TLS=1 even if AUTH_MODE=local", () => {
    withEnv(
      { PM_TU_TLS: "1", NEXT_PUBLIC_APP_URL: "https://10.1.5.37", AUTH_MODE: "local" },
      () => expect(sessionCookieSecure()).toBe(true)
    );
  });

  it("is false when PM_TU_TLS=0 even if APP_URL is https", () => {
    withEnv(
      {
        PM_TU_TLS: "0",
        NEXT_PUBLIC_APP_URL: "https://10.1.5.37",
        AUTH_MODE: "local",
        NODE_ENV: "production",
      },
      () => expect(sessionCookieSecure()).toBe(false)
    );
  });

  it("session cookie options are host-only with Max-Age", () => {
    withEnv({ PM_TU_TLS: "0", AUTH_MODE: "local" }, () => {
      const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
      const opts = sessionCookieOptions(exp);
      expect(opts.httpOnly).toBe(true);
      expect(opts.sameSite).toBe("lax");
      expect(opts.secure).toBe(false);
      expect(opts.path).toBe("/");
      expect(opts.maxAge).toBeGreaterThan(60);
      expect("domain" in opts).toBe(false);
    });
  });
});
