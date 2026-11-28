import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import {
  originFromRequest,
  requestOriginUrl,
  safeNextPath,
} from "@/lib/auth/request-url";

describe("requestOriginUrl", () => {
  it("preserves 127.0.0.1 Host even when nextUrl is localhost", () => {
    const request = new NextRequest("http://localhost:3000/projects", {
      headers: { host: "127.0.0.1:3000" },
    });
    const url = requestOriginUrl(request, "/login/mfa");
    expect(url.origin).toBe("http://127.0.0.1:3000");
    expect(url.pathname).toBe("/login/mfa");
  });

  it("prefers x-forwarded-host over Host", () => {
    const request = new NextRequest("http://localhost:3000/", {
      headers: {
        host: "localhost:3000",
        "x-forwarded-host": "127.0.0.1:3000",
        "x-forwarded-proto": "http",
      },
    });
    const url = requestOriginUrl(request, "/login", { next: "/projects" });
    expect(url.href).toBe("http://127.0.0.1:3000/login?next=%2Fprojects");
  });
});

describe("originFromRequest", () => {
  it("uses x-forwarded-host not the 0.0.0.0 bind address", () => {
    const request = new Request("https://0.0.0.0:3000/api/auth/login", {
      headers: {
        host: "0.0.0.0:3000",
        "x-forwarded-host": "10.1.5.37",
        "x-forwarded-proto": "https",
      },
    });
    expect(originFromRequest(request).origin).toBe("https://10.1.5.37");
  });
});

describe("safeNextPath", () => {
  it("allows a same-origin path", () => {
    expect(safeNextPath("/projects")).toBe("/projects");
    expect(safeNextPath("/inbox")).toBe("/inbox");
  });

  it("rejects open redirects", () => {
    expect(safeNextPath("https://evil.example/")).toBe("/projects");
    expect(safeNextPath("//evil.example")).toBe("/projects");
    expect(safeNextPath("\\evil")).toBe("/projects");
    expect(safeNextPath("")).toBe("/projects");
    expect(safeNextPath("/")).toBe("/projects");
  });
});
