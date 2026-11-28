import { describe, expect, it } from "vitest";

import {
  deleteOrgSecret,
  getOrgSecret,
  hasOrgSecret,
  orgSecretMeta,
  setOrgSecret,
} from "@/lib/secrets/store";
import { persistGlobal } from "@/lib/persistence/state";

describe("org secrets", () => {
  it("encrypts at rest and decrypts on read", () => {
    setOrgSecret("org-s", "smtp_password", "hunter2", "Tester");
    const row = persistGlobal().containers.get("org_secrets")!;
    const stored = JSON.stringify(Array.from((row.value as Map<string, unknown>).values()));
    expect(stored).not.toContain("hunter2");
    expect(getOrgSecret("org-s", "smtp_password")).toBe("hunter2");
    expect(orgSecretMeta("org-s", "smtp_password")).toMatchObject({ readable: true, updated_by: "Tester" });
    expect(hasOrgSecret("org-s", "resend_api_key")).toBe(false);
    deleteOrgSecret("org-s", "smtp_password");
    expect(getOrgSecret("org-s", "smtp_password")).toBeNull();
  });
});
