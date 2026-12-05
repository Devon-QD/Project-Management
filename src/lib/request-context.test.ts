import { afterEach, describe, expect, it } from "vitest";

import { extractClientIp } from "@/lib/request-context";

const prev = process.env.PM_TU_TRUST_PROXY;

afterEach(() => {
  if (prev === undefined) delete process.env.PM_TU_TRUST_PROXY;
  else process.env.PM_TU_TRUST_PROXY = prev;
});

describe("client IP", () => {
  it("trusted-proxy mode ignores a spoofed X-Forwarded-For and reads only Caddy's header", () => {
    process.env.PM_TU_TRUST_PROXY = "1";
    const spoofed = new Headers({
      "x-forwarded-for": "6.6.6.6, 203.0.113.9",
      "x-real-ip": "6.6.6.6",
      "cf-connecting-ip": "6.6.6.6",
      "x-client-ip": "203.0.113.9",
    });
    expect(extractClientIp(spoofed)).toBe("203.0.113.9");
  });

  it("trusted-proxy mode without Caddy's header gives no IP, not the spoofed one", () => {
    process.env.PM_TU_TRUST_PROXY = "1";
    const spoofed = new Headers({ "x-forwarded-for": "6.6.6.6", "x-real-ip": "6.6.6.6" });
    expect(extractClientIp(spoofed)).toBeNull();
  });

  it("without trusted-proxy mode the old order still applies (LAN install unchanged)", () => {
    delete process.env.PM_TU_TRUST_PROXY;
    expect(extractClientIp(new Headers({ "x-forwarded-for": "10.1.5.37, 10.1.1.1" }))).toBe(
      "10.1.5.37"
    );
    expect(
      extractClientIp(new Headers({ "x-client-ip": "10.1.5.40", "x-forwarded-for": "10.1.5.37" }))
    ).toBe("10.1.5.40");
  });
});
