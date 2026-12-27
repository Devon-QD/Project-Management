import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const root = path.join(process.cwd(), "src/app/api/internal");
const routes = fs.readdirSync(root);

describe("internal routes", () => {
  it.each(routes)("%s checks the server's own secret", (name) => {
    const source = fs.readFileSync(path.join(root, name, "route.ts"), "utf8");
    expect(source).toMatch(/hasBackupToken\(|internalDailyJob\(|timingSafeEqual\(/);
  });

  it("reach their code without a login, and every job the timer calls exists", () => {
    const middleware = fs.readFileSync("src/lib/supabase/middleware.ts", "utf8");
    expect(middleware).toContain('"/api/internal",');
    const boot = fs.readFileSync("src/lib/persistence/boot.ts", "utf8");
    const called = [...boot.matchAll(/path: "([a-z-]+)", from/g)].map((m) => m[1]!);
    expect(called.length).toBeGreaterThanOrEqual(5);
    for (const job of [...called, "email-queue"]) expect(routes).toContain(job);
  });
});
