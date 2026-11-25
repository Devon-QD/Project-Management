import { describe, expect, it } from "vitest";

import { sendViaProvider } from "@/lib/email/providers";
import {
  enqueueEmail,
  getEmailSettings,
  listQueuedEmails,
  saveEmailMessage,
  updateEmailSettings,
} from "@/lib/email/store";

describe("email store", () => {
  it("defaults to stub provider", () => {
    const s = getEmailSettings("org-email-test");
    expect(s.provider).toBe("stub");
    expect(s.enabled).toBe(true);
  });

  it("queues and stub-sends via provider", async () => {
    updateEmailSettings("org-email-test", { provider: "stub", enabled: true });
    const row = enqueueEmail({
      org_id: "org-email-test",
      to_email: "pm@pm-tu.local",
      subject: "Hello",
      html: "<p>Hi</p>",
      template_key: "test",
    });
    expect(listQueuedEmails()).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: row.id })])
    );
    const settings = getEmailSettings("org-email-test");
    const result = await sendViaProvider(settings, row);
    expect(result.ok).toBe(true);
    expect(result.provider).toBe("stub");
    row.status = "sent";
    row.provider = result.provider;
    saveEmailMessage(row);
    expect(row.status).toBe("sent");
  });
});
