import { describe, expect, it } from "vitest";

import { getLocalUser, listLocalUsers } from "@/lib/auth/local-users";
import { setUserTotpSecret } from "@/modules/users/store";

describe("setUserTotpSecret", () => {
  it("enrolls a viewer then restores mfa_required off when the secret is cleared", () => {
    const viewer = listLocalUsers().find((u) => u.email === "viewer@pm-tu.local");
    if (!viewer) throw new Error("missing viewer seed");
    const previousSecret = viewer.mfa_secret;

    const on = setUserTotpSecret(viewer.id, "JBSWY3DPEHPK3PXP");
    expect(on).toMatchObject({ ok: true, enrolled: true });
    expect(getLocalUser("viewer@pm-tu.local")?.mfa_secret).toBe("JBSWY3DPEHPK3PXP");
    expect(getLocalUser("viewer@pm-tu.local")?.mfa_required).toBe(true);

    const off = setUserTotpSecret(viewer.id, null);
    expect(off).toMatchObject({ ok: true, enrolled: false });
    expect(getLocalUser("viewer@pm-tu.local")?.mfa_secret).toBeNull();
    expect(getLocalUser("viewer@pm-tu.local")?.mfa_required).toBe(false);

    setUserTotpSecret(viewer.id, previousSecret);
  });
});
