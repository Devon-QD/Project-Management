import { describe, expect, it } from "vitest";

import { DEFAULT_AUTH_POLICY } from "@/lib/auth/constants";
import { getLocalUser, hashPassword } from "@/lib/auth/local-users";

describe("d3serv@outlook.com local login credentials", () => {
  it("is seeded as Admin with Password1 that matches hash", () => {
    const user = getLocalUser("  D3Serv@Outlook.com  ".trim().toLowerCase());
    expect(user).toBeTruthy();
    expect(user!.role_name).toBe("Admin");
    expect(user!.mfa_required).toBe(true);
    expect(user!.password_hash).toBe(hashPassword("Password1"));
  });

  it("Password1 is shorter than create-policy min length (login must still allow it)", () => {
    expect("Password1".length).toBeLessThan(DEFAULT_AUTH_POLICY.password_min_length);
  });
});
