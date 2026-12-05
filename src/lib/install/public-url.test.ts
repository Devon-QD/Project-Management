import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import { originFromRequest, requestOriginUrl } from "@/lib/auth/request-url";
import { sessionCookieSecure } from "@/lib/auth/constants";
import {
  normalizePublicUrl,
  publicAppUrl,
  publicUrlIsHttps,
} from "@/lib/install/config";

const saved = {
  PM_TU_PUBLIC_URL: process.env.PM_TU_PUBLIC_URL,
  PM_TU_TLS: process.env.PM_TU_TLS,
};

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("runtime public URL", () => {
  it("PM_TU_PUBLIC_URL wins over the build-time NEXT_PUBLIC_APP_URL", () => {
    expect(
      publicAppUrl("http://127.0.0.1:3000", {
        PM_TU_PUBLIC_URL: "https://acme.example.com/",
        NEXT_PUBLIC_APP_URL: "http://10.1.1.40:3001",
      })
    ).toBe("https://acme.example.com");
  });

  it("falls back to NEXT_PUBLIC_APP_URL, then the default (today's install)", () => {
    expect(
      publicAppUrl("http://127.0.0.1:3000", { NEXT_PUBLIC_APP_URL: "http://10.1.1.40:3001" })
    ).toBe("http://10.1.1.40:3001");
    expect(publicAppUrl("http://127.0.0.1:3000", {})).toBe("http://127.0.0.1:3000");
    expect(publicAppUrl("http://127.0.0.1:3000", { PM_TU_PUBLIC_URL: "not a url" })).toBe(
      "http://127.0.0.1:3000"
    );
  });

  it("normalises and rejects non-http schemes", () => {
    expect(normalizePublicUrl(" https://a.example.com// ")).toBe("https://a.example.com");
    expect(normalizePublicUrl("javascript:alert(1)")).toBeNull();
    expect(normalizePublicUrl("")).toBeNull();
  });

  it("knows when the public address is https", () => {
    expect(publicUrlIsHttps({ PM_TU_PUBLIC_URL: "https://a.example.com" })).toBe(true);
    expect(publicUrlIsHttps({ NEXT_PUBLIC_APP_URL: "http://10.1.1.40:3001" })).toBe(false);
  });

  it("redirects go to PM_TU_PUBLIC_URL, not a forged Host", () => {
    process.env.PM_TU_PUBLIC_URL = "https://acme.example.com";
    const request = new NextRequest("http://0.0.0.0:3000/projects", {
      headers: { host: "evil.example.net", "x-forwarded-host": "evil.example.net" },
    });
    expect(requestOriginUrl(request, "/login", { next: "/projects" }).href).toBe(
      "https://acme.example.com/login?next=%2Fprojects"
    );
    expect(originFromRequest(request).origin).toBe("https://acme.example.com");
  });

  it("without PM_TU_PUBLIC_URL redirects keep the browser's host (unchanged)", () => {
    delete process.env.PM_TU_PUBLIC_URL;
    const request = new NextRequest("http://0.0.0.0:3000/projects", {
      headers: { host: "10.1.1.40:3001" },
    });
    expect(requestOriginUrl(request, "/login").origin).toBe("http://10.1.1.40:3001");
  });

  it("an https PM_TU_PUBLIC_URL makes the session cookie Secure", () => {
    delete process.env.PM_TU_TLS;
    process.env.PM_TU_PUBLIC_URL = "https://acme.example.com";
    expect(sessionCookieSecure()).toBe(true);
    process.env.PM_TU_TLS = "0";
    expect(sessionCookieSecure()).toBe(false);
  });
});
