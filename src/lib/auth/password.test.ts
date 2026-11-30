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
