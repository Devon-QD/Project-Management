import { describe, expect, it } from "vitest";

import { attachSessionDisplay } from "@/lib/audit/session-display";

describe("attachSessionDisplay", () => {
  const sessions = new Map([
    ["sid-live", { user_agent: "Chrome/macOS", ip: "10.0.0.8" }],
  ]);

  it("joins stored session_id to user_sessions for display", () => {
    expect(
      attachSessionDisplay(
        { session_id: "sid-live", ip: "127.0.0.1", user_agent: "fallback" },
        sessions
      )
    ).toEqual({
      session_id: "sid-live",
      session_user_agent: "Chrome/macOS",
      session_ip: "10.0.0.8",
    });
  });

  it("falls back to the audit row's own IP/UA when the session row is gone", () => {
    expect(
      attachSessionDisplay(
        {
          session_id: "sid-gone",
          ip: "192.168.1.4",
          user_agent: "Mozilla/5.0",
        },
        sessions
      )
    ).toEqual({
      session_id: "sid-gone",
      session_user_agent: "Mozilla/5.0",
      session_ip: "192.168.1.4",
    });
  });

  it("does not invent a session for old rows that have none", () => {
    expect(
      attachSessionDisplay(
        { session_id: null, ip: "9.9.9.9", user_agent: "curl/8" },
        sessions
      )
    ).toEqual({
      session_id: null,
      session_user_agent: null,
      session_ip: null,
    });
  });
});
