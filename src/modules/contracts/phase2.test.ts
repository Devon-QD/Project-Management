import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { ensureContractLibrary } from "@/modules/contracts/library";
import {
  draftCertificateFromStatement,
  grantExtensionOfTime,
  onSecurityRecorded,
  onStatementSubmitted,
  onVariationInstructed,
} from "@/modules/contracts/money";
import {
  listDeadlines,
  listTaskTemplates,
  upsertContract,
  type ProjectContract,
} from "@/modules/contracts/store";
import { CONTRACT_LIBRARY_IDS } from "@/modules/contracts/library";
import { createChangeOrder } from "@/modules/field-control/store";
import { createPayApp, submitPayApp, getPayApp } from "@/modules/scale/store";
import { listTasks } from "@/modules/tasks/store";
import { listBaselines } from "@/modules/schedule/baselines";
import { registerCsv } from "@/modules/contracts/export-registers";

const ORG = "00000000-0000-4000-8000-000000000001";

function contract(side: ProjectContract["our_side"], projectId: string): ProjectContract {
  const row: ProjectContract = {
    id: randomUUID(),
    org_id: ORG,
    project_id: projectId,
    edition_id: CONTRACT_LIBRARY_IDS.red2017,
    our_side: side,
    default_view_key: side === "employer" ? "payments" : side === "engineer" ? "awaiting_action" : "claims",
    reference: "MC-T",
    title: "Test",
    commencement_date: "2026-01-06",
    time_for_completion_days: 120,
    accepted_contract_amount: 1_000_000,
    currency: "TTD",
    is_primary: true,
    status: "active",
  };
  upsertContract(row);
  return row;
}

describe("FIDIC phase 2 money and time", () => {
  it("seeds payment/variation/security rules with clause refs only", () => {
    ensureContractLibrary();
    const tmpls = listTaskTemplates(CONTRACT_LIBRARY_IDS.red2017);
    expect(tmpls.some((t) => t.perspective === "contractor" && t.rule_key === "payment.pay.employer")).toBe(true);
    expect(tmpls.some((t) => t.perspective === "employer" && t.rule_key === "payment.pay.employer")).toBe(true);
    expect(tmpls.some((t) => t.perspective === "engineer" && t.rule_key === "payment.ipc.engineer")).toBe(true);
    const blob = JSON.stringify(tmpls);
    expect(blob).not.toMatch(/The Contractor shall/i);
    expect(blob).not.toMatch(/Sub-Clause/i);
  });

  it("creates certify and pay deadlines on Statement, tasks only for matching side", () => {
    ensureContractLibrary();
    const pidE = `p-eng-${randomUUID()}`;
    const pidC = `p-con-${randomUUID()}`;
    const eng = contract("engineer", pidE);
    const con = contract("contractor", pidC);

    const stE = createPayApp({
      org_id: ORG,
      project_id: pidE,
      period: "2026-11",
      amount_base: 10_000,
      contract_id: eng.id,
      period_end: "2026-11-30",
    });
    submitPayApp(stE.id, "2026-11-25");
    onStatementSubmitted({
      contract: eng,
      statement: getPayApp(stE.id)!,
      orgId: ORG,
      receivedAt: "2026-11-25",
    });

    const stC = createPayApp({
      org_id: ORG,
      project_id: pidC,
      period: "2026-11",
      amount_base: 10_000,
      contract_id: con.id,
      period_end: "2026-11-30",
    });
    submitPayApp(stC.id, "2026-11-25");
    onStatementSubmitted({
      contract: con,
      statement: getPayApp(stC.id)!,
      orgId: ORG,
      receivedAt: "2026-11-25",
    });

    const engDl = listDeadlines(eng.id, true);
    expect(engDl.some((d) => d.rule_key === "payment.ipc.engineer" && d.is_ours)).toBe(true);
    expect(engDl.some((d) => d.rule_key === "payment.pay.employer" && !d.is_ours)).toBe(true);

    const engTasks = listTasks(pidE).filter((t) => t.auto_generated);
    expect(engTasks.some((t) => t.title.includes("Certify"))).toBe(true);
    expect(engTasks.some((t) => t.title.includes("Pay certified"))).toBe(false);

    const conTasks = listTasks(pidC).filter((t) => t.auto_generated);
    expect(conTasks.some((t) => t.title.includes("Track payment"))).toBe(true);
    expect(conTasks.some((t) => t.title.includes("Certify"))).toBe(false);
  });

  it("draft certificate applies retention and advance recovery", () => {
    ensureContractLibrary();
    const pid = `p-cert-${randomUUID()}`;
    const c = contract("engineer", pid);
    const st = createPayApp({
      org_id: ORG,
      project_id: pid,
      period: "2026-11",
      amount_base: 100_000,
      retention_pct: 0.1,
      contract_id: c.id,
      period_end: "2026-11-30",
    });
    submitPayApp(st.id, "2026-11-25");
    const cert = draftCertificateFromStatement({
      contract: c,
      statement: getPayApp(st.id)!,
      orgId: ORG,
    });
    expect(cert.retention_base).toBe(10_000);
    expect(cert.amount_certified_base).toBe(100_000);
    expect(cert.kind).toBe("interim");
  });

  it("variation instruction generates contractor price task only on contractor side", () => {
    ensureContractLibrary();
    const pid = `p-var-${randomUUID()}`;
    const c = contract("contractor", pid);
    const v = createChangeOrder({
      org_id: ORG,
      project_id: pid,
      title: "Extra piling",
      amount_base: 5_000,
      contract_id: c.id,
      variation_kind: "instruction",
      instructed_at: "2026-11-18",
    });
    onVariationInstructed({
      contract: c,
      variation: v,
      orgId: ORG,
      instructedAt: "2026-11-18",
    });
    expect(listTasks(pid).some((t) => t.title.includes("Price variation"))).toBe(true);
  });

  it("EOT approval snapshots a named baseline", () => {
    ensureContractLibrary();
    const pid = `p-eot-${randomUUID()}`;
    const c = contract("contractor", pid);
    const { row, baseline } = grantExtensionOfTime({
      contract: c,
      orgId: ORG,
      daysGranted: 21,
      approvedAt: "2026-11-22",
    });
    expect(row.days_granted).toBe(21);
    expect(row.new_completion_date).toBe("2026-05-27");
    expect(baseline.kind).toBe("eot");
    expect(listBaselines(pid).some((b) => b.id === baseline.id)).toBe(true);
  });

  it("security expiry creates a deadline on the expiry date", () => {
    ensureContractLibrary();
    const pid = `p-sec-${randomUUID()}`;
    const c = contract("employer", pid);
    onSecurityRecorded({
      contract: c,
      orgId: ORG,
      security: {
        id: randomUUID(),
        org_id: ORG,
        contract_id: c.id,
        project_id: pid,
        kind: "performance",
        amount: 50_000,
        currency: "TTD",
        expires_at: "2027-01-15",
        status: "active",
      },
    });
    const dl = listDeadlines(c.id).find((d) => d.rule_key === "security.expiry");
    expect(dl?.due_date).toBe("2027-01-15");
  });

  it("register CSV uses clause keys not FIDIC prose", () => {
    const csv = registerCsv("claims", {
      claims: [
        {
          id: "1",
          org_id: ORG,
          contract_id: "c",
          project_id: "p",
          number: "CLM-001",
          claimant: "contractor",
          kind: "both",
          event_summary: "Access delay",
          aware_date: "2026-11-20",
          status: "open",
        },
      ],
      notices: [],
      variations: [],
      certificates: [],
      securities: [],
      eot: [],
      deadlines: [],
    });
    expect(csv).toMatch(/CLM-001/);
    expect(csv).not.toMatch(/The Contractor shall/);
  });
});
