import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { sendViaProvider } = vi.hoisted(() => ({
  sendViaProvider: vi.fn(async () => ({ ok: true, provider: "smtp", messageId: "m1" })),
}));
vi.mock("@/lib/email/providers", () => ({ sendViaProvider }));

import { drainEmailQueue } from "@/lib/email/send";
import { enqueueEmail, getEmailMessage, updateEmailSettings } from "@/lib/email/store";

const mail = (org: string) =>
  enqueueEmail({ org_id: org, to_email: "a@example.com", subject: "Hi", html: "<p>Hi</p>" });

describe("drainEmailQueue", () => {
  beforeEach(() => sendViaProvider.mockClear());

  it("sends what is waiting once email is set up", async () => {
    updateEmailSettings("org-a", { provider: "smtp", enabled: true, smtp_host: "mail.test" });
    const m = mail("org-a");
    await drainEmailQueue();
    expect(getEmailMessage(m.id)!.status).toBe("sent");
    await drainEmailQueue();
    expect(sendViaProvider).toHaveBeenCalledTimes(1);
  });

  it("keeps messages waiting, not marked sent, while no mail server is set up", async () => {
    updateEmailSettings("org-b", { provider: "stub", enabled: true });
    const m = mail("org-b");
    await drainEmailQueue();
    expect(sendViaProvider).not.toHaveBeenCalled();
    expect(getEmailMessage(m.id)!.status).toBe("queued");
  });

  it("drops messages that waited more than a day instead of sending old news", async () => {
    updateEmailSettings("org-a", { provider: "smtp", enabled: true, smtp_host: "mail.test" });
    const m = mail("org-a");
    await drainEmailQueue(10, Date.now() + 25 * 3_600_000);
    expect(sendViaProvider).not.toHaveBeenCalled();
    expect(getEmailMessage(m.id)!.status).toBe("failed");
  });

  it("sends a message again when the app stopped while sending it, but not while it is being sent", async () => {
    updateEmailSettings("org-a", { provider: "smtp", enabled: true, smtp_host: "mail.test" });
    const m = mail("org-a");
    sendViaProvider.mockRejectedValueOnce(new Error("stopped"));
    await expect(drainEmailQueue()).rejects.toThrow("stopped");
    expect(getEmailMessage(m.id)!.status).toBe("sending");
    await drainEmailQueue();
    expect(sendViaProvider).toHaveBeenCalledTimes(1);
    await drainEmailQueue(10, Date.now() + 16 * 60_000);
    expect(getEmailMessage(m.id)!.status).toBe("sent");
  });

  it("gives up on a message whose last try was cut off", async () => {
    const m = mail("org-a");
    m.status = "sending";
    m.attempts = m.max_attempts;
    await drainEmailQueue();
    expect(sendViaProvider).not.toHaveBeenCalled();
    expect(getEmailMessage(m.id)!.status).toBe("failed");
  });

  it("tries a failed message again only after its wait", async () => {
    updateEmailSettings("org-a", { provider: "smtp", enabled: true, smtp_host: "mail.test" });
    sendViaProvider.mockResolvedValueOnce({ ok: false, provider: "smtp", error: "busy" } as never);
    const m = mail("org-a");
    await drainEmailQueue();
    await drainEmailQueue();
    expect(sendViaProvider).toHaveBeenCalledTimes(1);
    await drainEmailQueue(10, Date.now() + 2 * 60_000);
    expect(getEmailMessage(m.id)!.status).toBe("sent");
  });
});
