import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { newClientId } from "@/lib/client-id";

/**
 * On plain http (LAN installs) browsers leave out crypto.randomUUID and
 * navigator.clipboard. New checklist items vanished for that reason
 * (1.46 to 1.55), and tests on localhost never saw it.
 */
afterEach(() => vi.unstubAllGlobals());

describe("newClientId", () => {
  it("makes unique v4 ids without crypto.randomUUID", () => {
    const real = globalThis.crypto;
    vi.stubGlobal("crypto", { getRandomValues: (a: Uint8Array) => real.getRandomValues(a as Uint8Array<ArrayBuffer>) });
    const ids = Array.from({ length: 200 }, () => newClientId());
    expect(new Set(ids).size).toBe(200);
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });
});

/** Client files that already cope when the browser lacks these. */
const GUARDED = new Set(["components/live/live-connection.ts", "components/live/presence.tsx"]);

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : /(?<!\.test)\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe("client code on plain http", () => {
  it("takes ids and copies text through the helpers", () => {
    const src = path.resolve(__dirname, "..");
    const bad = files(src)
      .filter((f) => !GUARDED.has(path.relative(src, f)))
      .filter((f) => {
        const text = readFileSync(f, "utf8");
        return /^\s*["']use client["']/m.test(text) && /crypto\.randomUUID|navigator\.clipboard/.test(text);
      })
      .map((f) => path.relative(src, f));
    expect(bad).toEqual([]);
  });
});
