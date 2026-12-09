import { describe, expect, it } from "vitest";

import { digestDue, digestItems } from "@/modules/notifications/digest";
import type { AppNotification } from "@/modules/notifications/store";

const U = "u1";
const row = (over: Partial<AppNotification>): AppNotification => ({
  id: Math.random().toString(36),
  org_id: "o",
  user_id: U,
  title: "t",
  body: "b",
  event_key: "task.progress",
  project_id: "p",
  entity_type: "task",
  entity_id: "x",
  channels: ["in_app"],
  read_at: null,
  created_at: "2026-12-09T12:00:00.000Z",
  ...over,
});

describe("digestDue", () => {
  // 2026-12-14 is a Monday; 15:00 UTC = 11:00 in Port of Spain.
  const monday = new Date("2026-12-14T15:00:00Z");
  const tuesday = new Date("2026-12-15T15:00:00Z");

  it("sends daily once per day", () => {
    const prefs = { digest: "daily", email_enabled: true };
    expect(digestDue(prefs, tuesday)).toBe(true);
    expect(digestDue({ ...prefs, last_digest_at: "2026-12-15T11:00:00Z" }, tuesday)).toBe(false);
    expect(digestDue({ ...prefs, last_digest_at: "2026-12-14T11:00:00Z" }, tuesday)).toBe(true);
  });

  it("sends weekly on Mondays only", () => {
    const prefs = { digest: "weekly", email_enabled: true };
    expect(digestDue(prefs, monday)).toBe(true);
    expect(digestDue(prefs, tuesday)).toBe(false);
  });

  it("never sends when off or email is off", () => {
    expect(digestDue({ digest: "off", email_enabled: true }, tuesday)).toBe(false);
    expect(digestDue({ digest: "daily", email_enabled: false }, tuesday)).toBe(false);
  });
});

describe("digestItems", () => {
  it("keeps unread task changes not already emailed", () => {
    const keep = row({});
    const rows = [
      keep,
      row({ read_at: "2026-12-09T13:00:00Z" }),
      row({ meta: { emailed: true } }),
      row({ event_key: "mention.created" }),
      row({ user_id: "other" }),
      row({ created_at: "2026-12-01T00:00:00Z" }),
    ];
    expect(digestItems(U, rows, "2026-12-08T00:00:00Z")).toEqual([keep]);
  });
});
