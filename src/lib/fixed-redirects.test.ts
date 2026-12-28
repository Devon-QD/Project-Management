/**
 * A page that only redirects must also be listed in next.config.ts, so the
 * browser gets a real HTTP redirect. Under a loading.tsx the page's own
 * redirect() comes after the response has started: "Application error"
 * showed for a second at `/` up to 1.55.0.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import nextConfig from "../../next.config";

const APP = path.join(process.cwd(), "src/app");

/** Unconditional `redirect("...")` as a statement of its own. */
const FIXED_REDIRECT = /^ {2}redirect\((?:"([^"]+)"|`([^`]+)`)\);$/m;

function fixedRedirects() {
  return readdirSync(APP, { recursive: true, encoding: "utf8" })
    .filter((f) => path.basename(f) === "page.tsx")
    .flatMap((f) => {
      const m = FIXED_REDIRECT.exec(readFileSync(path.join(APP, f), "utf8"));
      if (!m) return [];
      const segments = path
        .dirname(f)
        .split(path.sep)
        .filter((s) => s !== "." && !s.startsWith("("))
        .map((s) => s.replace(/^\[(\w+)\]$/, ":$1"));
      return [
        {
          source: `/${segments.join("/")}`,
          destination: (m[1] ?? m[2] ?? "").replace(/\$\{(\w+)\}/g, ":$1"),
        },
      ];
    });
}

describe("fixed redirects", () => {
  it("are HTTP redirects from next.config.ts", async () => {
    const pages = fixedRedirects();
    expect(pages).toContainEqual({ source: "/admin", destination: "/settings" });
    const config = await nextConfig.redirects!();
    for (const page of pages) {
      expect(config).toContainEqual({ ...page, permanent: false });
    }
  });

  it("leave `/` alone: Home lives there since 1.56.0", async () => {
    const config = await nextConfig.redirects!();
    expect(config.map((r) => r.source)).not.toContain("/");
  });
});
