import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import { requestOriginUrl } from "@/lib/auth/request-url";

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
