import { describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { closeOutFidicOnComplete } from "@/modules/contracts/close-out";
import {
  listCertificates,
  upsertCertificate,
  upsertContract,
} from "@/modules/contracts/store";
import { completeProject } from "@/modules/projects/complete";
import { createProjectFromWizard } from "@/modules/projects/store";
import { createTask, updateTask } from "@/modules/tasks/store";

function unique() {
  return `CLO-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

describe("FIDIC close-out on mark complete", () => {
  it("drafts first-half and remaining retention from certified held only", () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "Close-out retention",
      code: unique(),
      start_date: "2026-01-06",
      end_date: "2026-12-31",
      creator: { id: "u1", name: "Tester" },
    });
    const task = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Last work",
      start_date: "2026-02-01",
      end_date: "2026-02-20",
    });
    updateTask(task.id, { status: "done", progress: 100 });
    const contractId = crypto.randomUUID();
    upsertContract({
      id: contractId,
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      edition_id: "fidic-red-2017",
      our_side: "contractor",
      reference: "RET-01",
      title: "Retention probe",
      currency: "TTD",
      is_primary: true,
      status: "active",
      locked_at: null,
      locked_by: null,
    });
    upsertCertificate({
      id: crypto.randomUUID(),
      org_id: DEMO_ORG_ID,
      contract_id: contractId,
      project_id: project.id,
      kind: "interim",
      number: "IPC-001",
      amount_certified_base: 100_000,
      retention_base: 10_000,
      advance_recovery_base: 0,
      delay_damages_base: 0,
      currency: "TTD",
      status: "certified",
    });
    const result = completeProject(project.id);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.fidic?.retentionHeld).toBe(10_000);
    expect(result.fidic?.firstHalfRelease).toBe(5_000);
    expect(result.fidic?.remainingRetention).toBe(5_000);
    expect(result.fidic?.completionCert?.number).toMatch(/^CPC-/);
    expect(result.fidic?.finalCert?.number).toMatch(/^FPC-/);
    const certs = listCertificates(project.id, contractId);
    expect(certs.some((c) => c.kind === "completion" && c.status === "draft")).toBe(
      true
    );
    expect(certs.some((c) => c.kind === "final" && c.status === "draft")).toBe(true);
    const again = closeOutFidicOnComplete(project.id);
    expect(again.completionCert?.id).toBe(result.fidic?.completionCert?.id);
    expect(certs.filter((c) => c.kind === "completion")).toHaveLength(1);
  });
});
