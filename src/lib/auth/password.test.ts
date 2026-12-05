import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  hashPassword,
  hashPasswordAsync,
  needsRehash,
  verifyPassword,
  verifyPasswordSync,
} from "@/lib/auth/password";

describe("password hashing", () => {
  it("salts: the same password hashes differently each time", () => {
    const a = hashPassword("Correct horse 1");
    const b = hashPassword("Correct horse 1");
    expect(a).not.toBe(b);
    expect(a.startsWith("scrypt$")).toBe(true);
  });

  it("verifies scrypt hashes (sync and async)", async () => {
    const h = await hashPasswordAsync("Correct horse 1");
    expect(await verifyPassword("Correct horse 1", h)).toBe(true);
    expect(await verifyPassword("wrong", h)).toBe(false);
    expect(verifyPasswordSync("Correct horse 1", h)).toBe(true);
    expect(needsRehash(h)).toBe(false);
  });

  it("accepts legacy unsalted SHA-256 rows and flags them for rehash", async () => {
    const legacy = createHash("sha256").update("Password123!").digest("hex");
    expect(await verifyPassword("Password123!", legacy)).toBe(true);
    expect(await verifyPassword("nope", legacy)).toBe(false);
    expect(needsRehash(legacy)).toBe(true);
  });

  it("rejects empty or malformed stored values", async () => {
    expect(await verifyPassword("x", null)).toBe(false);
    expect(await verifyPassword("x", "scrypt$bad")).toBe(false);
    expect(await verifyPassword("x", "")).toBe(false);
  });
});

describe("login rate limit", () => {
  it("counts only failures and clears on success", async () => {
    const rl = await import("@/lib/rate-limit");
    rl.resetRateLimits();
    for (let i = 0; i < 30; i++) expect(rl.loginRateLimit("10.0.0.1", `user${i}@x`).ok).toBe(true);
    for (let i = 0; i < 10; i++) rl.noteLoginFailure("10.0.0.2", "a@x");
    expect(rl.loginRateLimit("10.0.0.2", "a@x").ok).toBe(false);
    expect(rl.loginRateLimit("10.0.0.2", "b@x").ok).toBe(true);
    rl.noteLoginSuccess("a@x");
    expect(rl.loginRateLimit("10.0.0.2", "a@x").ok).toBe(true);
  });
});
