import { randomUUID } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

const { who, mail } = vi.hoisted(() => ({
  who: { session: {} as Record<string, unknown> },
  mail: [] as { to_email: string; subject: string; html?: string }[],
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/modules/auth/actions", () => ({ requireSession: async () => who.session }));
vi.mock("@/lib/audit/log", () => ({ logAudit: async () => undefined }));
vi.mock("@/lib/events/emit", () => ({ emitEvent: async () => undefined }));
vi.mock("@/lib/email/send", () => ({
  queueEmail: async (m: (typeof mail)[number]) => void mail.push(m),
}));

import { saveLocalUser } from "@/lib/auth/local-users";
import { ROLE_IDS } from "@/lib/permissions";
import { listCostCodes } from "@/modules/budget/store";
import { createCompany } from "@/modules/directory/store";
import { listNotifications } from "@/modules/notifications/store";
import {
  convertPRAction,
  createPRAction,
  decideApprovalAction,
  decidePRAction,
  receiveDeliveryAction,
  sendPOAction,
  submitPOAction,
  submitPRAction,
  updatePRAction,
} from "@/modules/procurement/actions";
import { runProcurementDaily } from "@/modules/procurement/notify";
import {
  getPO,
  listApprovals,
  listDeliveries,
  renderPoPdfHtml,
} from "@/modules/procurement/store";
import { getSupplier } from "@/modules/procurement/suppliers/store";
import { _seedProject, type Project } from "@/modules/projects/store";

const ORG = "00000000-0000-4000-8000-000000000001";

function person(name: string, role: keyof typeof ROLE_IDS) {
  const id = randomUUID();
  saveLocalUser({
    id,
    org_id: ORG,
    email: `${name}@example.test`,
    password_hash: "x",
    full_name: name,
    role_id: ROLE_IDS[role],
    role_name: role,
    role_ids: [ROLE_IDS[role]],
    role_names: [role],
    status: "active",
    mfa_required: false,
    mfa_secret: null,
    failed_login_count: 0,
    locked_until: null,
  });
  return {
    sub: id,
    email: `${name}@example.test`,
    full_name: name,
    org_id: ORG,
    role_id: ROLE_IDS[role],
    role_name: role,
    role_ids: [ROLE_IDS[role]],
    role_names: [role],
    status: "active",
  };
}

const form = (values: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
};

describe("a purchase, from request to delivery", () => {
  it("is approved, ordered, sent, partly received and scored", async () => {
    const buyer = person("buyer", "Admin");
    const boss = person("boss", "Admin");
    const projectId = randomUUID();
    _seedProject({
      id: projectId,
      org_id: ORG,
      code: "BUY",
      name: "Buying test",
      status: "active",
      currency: "TTD",
      created_by: buyer.sub,
      deleted_at: null,
    } as unknown as Project, []);
    const code = listCostCodes()[0]!.id;
    const supplier = createCompany({
      org_id: ORG,
      name: "Bolts <b>& Co</b>",
      company_type: "supplier",
      email: "orders@bolts.test",
    } as Parameters<typeof createCompany>[0]);
    const line = (description: string, qty: number, price: number) => ({
      description,
      qty,
      unit: "ea",
      price,
      cost_code_id: code,
    });

    who.session = buyer;
    const made = await createPRAction(
      form({
        project_id: projectId,
        title: "Fixings",
        lines: JSON.stringify([line("Bolts", 10, 5), line("Nuts", 10, 2)]),
      })
    );
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const prId = made.pr.id;
    expect(made.pr.items).toHaveLength(2);

    // Not before it is approved, and only from a chosen supplier.
    expect((await convertPRAction(prId, { supplier_id: supplier.id })).ok).toBe(false);
    await submitPRAction(prId);
    const toBoss = () => listNotifications(boss.sub).map((n) => n.title);
    expect(toBoss().some((t) => t.includes("Fixings"))).toBe(true);
    who.session = boss;
    expect((await decidePRAction(prId, "approved")).ok).toBe(true);

    // Changing an approved request sends it back.
    who.session = buyer;
    const lines = JSON.stringify([line("Bolts", 10, 5), line("Nuts", 20, 2)]);
    const edited = await updatePRAction(form({ id: prId, title: "Fixings", lines }));
    expect(edited.ok && edited.pr.status).toBe("submitted");
    who.session = boss;
    await decidePRAction(prId, "approved");
    expect((await convertPRAction(prId, { supplier_id: "nobody" })).ok).toBe(false);
    const converted = await convertPRAction(prId, { supplier_id: supplier.id });
    expect(converted.ok).toBe(true);
    if (!converted.ok) return;
    const poId = converted.po.id;
    expect(getPO(poId)!.lines).toHaveLength(2);
    expect(getPO(poId)!.total_base).toBe(90);

    who.session = buyer;
    const sent = await submitPOAction(poId);
    expect(sent.ok && sent.told).toBeGreaterThan(0);
    const approval = listApprovals("pending").find((a) => a.entity_id === poId)!;
    // Nobody decides in time: it goes to an Admin, once.
    const later = new Date(Date.parse(approval.due_at) + 1000);
    expect((await runProcurementDaily(later)).escalated).toBeGreaterThan(0);
    expect(approval.status).toBe("escalated");
    who.session = boss;
    expect((await decideApprovalAction(approval.id, "approved")).ok).toBe(true);
    expect(listNotifications(buyer.sub).some((n) => n.event_key === "po.approved")).toBe(true);

    // A date is needed; the supplier gets the order, safely escaped.
    who.session = buyer;
    expect((await sendPOAction(poId)).ok).toBe(false);
    const out = await sendPOAction(poId, { expected_delivery: "2020-01-10", email: true });
    expect(out.ok && out.emailed).toBe("orders@bolts.test");
    expect(mail.some((m) => m.to_email === "orders@bolts.test")).toBe(true);
    expect(renderPoPdfHtml(getPO(poId)!)).not.toContain("<b>&");

    // Missed its date: flagged by the morning job.
    await runProcurementDaily();
    const first = listDeliveries(projectId).find((d) => d.po_id === poId)!;
    expect(first.status).toBe("late");

    // Part of it comes, then the rest.
    await receiveDeliveryAction(first.id, { received_date: "2020-01-20", rest_expected: "2020-02-01" });
    expect(getPO(poId)!.status).toBe("partially_received");
    const rest = listDeliveries(projectId).find((d) => d.po_id === poId && d.status === "scheduled")!;
    expect((await receiveDeliveryAction(first.id)).ok).toBe(false);
    await receiveDeliveryAction(rest.id, { received_date: "2020-01-31" });
    expect(getPO(poId)!.status).toBe("received");

    const score = getSupplier(supplier.id)!.scorecard;
    expect(score).toMatchObject({ on_time_pct: 50, late_deliveries: 1, spend_base: 90, open_pos: 0 });
  });
});
