import { describe, expect, it } from "vitest";

import {
  appendAuditLog,
  appendAuthEvent,
  countRecentFailedLogins,
  verifyAuditChain,
} from "@/lib/audit/store";

describe("audit store", () => {
  it("chains auth event hashes", () => {
    const a = appendAuthEvent({
      org_id: null,
      event_type: "login_failed",
      user_id: null,
      email_attempted: "a@test.local",
      ip: "1.1.1.1",
      city: null,
      region: null,
      country: null,
      user_agent: null,
      new_device: false,
      new_country: false,
      suspicious: false,
      suspicious_reason: null,
      failure_reason: "bad_password",
      request_id: null,
    });
    const b = appendAuthEvent({
      org_id: null,
      event_type: "login_success",
      user_id: "u1",
      email_attempted: "a@test.local",
      ip: "1.1.1.1",
      city: null,
      region: null,
      country: null,
      user_agent: null,
      new_device: false,
      new_country: false,
      suspicious: false,
      suspicious_reason: null,
      failure_reason: null,
      request_id: null,
    });
    expect(b.prev_hash).toBe(a.hash);
    expect(a.hash).toHaveLength(64);
  });

  it("verifies per-org audit chain", () => {
    const org = "org-chain-test";
    appendAuditLog({
      org_id: org,
      actor_id: "u1",
      actor_name: "Test",
      actor_email: "t@test.local",
      actor_role: "Admin",
      action: "create",
      entity_type: "project",
      entity_id: "p1",
      entity_label: "Demo",
      project_id: "p1",
      before_data: null,
      after_data: { name: "Demo" },
      changed_fields: ["name"],
      ip: null,
      user_agent: null,
      request_id: null,
    });
    appendAuditLog({
      org_id: org,
      actor_id: "u1",
      actor_name: "Test",
      actor_email: "t@test.local",
      actor_role: "Admin",
      action: "update",
      entity_type: "project",
      entity_id: "p1",
      entity_label: "Demo 2",
      project_id: "p1",
      before_data: { name: "Demo" },
      after_data: { name: "Demo 2" },
      changed_fields: ["name"],
      ip: null,
      user_agent: null,
      request_id: null,
    });
    expect(verifyAuditChain(org)).toEqual({ ok: true, checked: 2 });
  });

  it("counts recent failed logins", () => {
    const email = `fail-${Date.now()}@test.local`;
    for (let i = 0; i < 3; i++) {
      appendAuthEvent({
        org_id: null,
        event_type: "login_failed",
        user_id: null,
        email_attempted: email,
        ip: "9.9.9.9",
        city: null,
        region: null,
        country: null,
        user_agent: null,
        new_device: false,
        new_country: false,
        suspicious: false,
        suspicious_reason: null,
        failure_reason: "bad_password",
        request_id: null,
      });
    }
    expect(
      countRecentFailedLogins({ email, withinMs: 15 * 60_000 })
    ).toBeGreaterThanOrEqual(3);
  });
});
