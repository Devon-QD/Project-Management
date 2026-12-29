import { randomUUID } from "node:crypto";

import { addCalendarDays, todayIsoAst } from "@/modules/contracts/calendar";
import { ensureDeadline } from "@/modules/contracts/deadlines";
import { listLocalUsers } from "@/lib/auth/local-users";
import {
  getContract,
  getContractRoleByKey,
  listParties,
  listTaskTemplates,
  upsertTaskLink,
  type ContractClaim,
  type ContractDeadline,
  type ContractOurSide,
  type ProjectContract,
} from "@/modules/contracts/store";
import { createTask, listTasks, updateTask, type Task } from "@/modules/tasks/store";

function matchesOurSide(ourSide: ContractOurSide, perspective: string) {
  if (perspective === "any") return true;
  return perspective === ourSide;
}

function assigneeForRole(contractId: string, roleKey: string | null | undefined) {
  if (!roleKey) return { id: null, name: null };
  const role = getContractRoleByKey(roleKey);
  if (!role) return { id: null, name: null };
  const party = listParties(contractId).find(
    (p) => p.is_our_side && p.role_id === role.id && !p.valid_to
  );
  if (!party?.user_id) return { id: null, name: null };
  const user = listLocalUsers().find((u) => u.id === party.user_id);
  return { id: party.user_id, name: user?.full_name ?? party.authority_notes ?? null };
}

function taskForDeadline(projectId: string, deadlineId: string): Task | undefined {
  return listTasks(projectId).find(
    (t) =>
      t.contract_deadline_id === deadlineId &&
      !t.deleted_at &&
      t.status !== "cancelled"
  );
}

export function onClaimAware(claim: ContractClaim) {
  const contract = getContract(claim.contract_id);
  if (!contract) return;

  const ruleKeys =
    claim.claimant === "employer"
      ? ["claim.notice.employer"]
      : ["claim.notice.contractor"];

  for (const ruleKey of ruleKeys) {
    const deadline = ensureDeadline({
      contract,
      projectId: claim.project_id,
      orgId: claim.org_id,
      sourceType: "contract_claim",
      sourceId: claim.id,
      ruleKey,
      anchorDate: claim.aware_date,
      anchorEventKey: "claim_aware",
    });
    if (!deadline) continue;
    generateTaskForDeadline(contract, deadline, "claim_aware");
  }
}

export function onNoticeIssued(input: {
  contractId: string;
  claimId: string;
  projectId: string;
  orgId: string;
  issuedDate: string;
}) {
  const contract = getContract(input.contractId);
  if (!contract) return;

  const detailed = ensureDeadline({
    contract,
    projectId: input.projectId,
    orgId: input.orgId,
    sourceType: "contract_claim",
    sourceId: input.claimId,
    ruleKey: "claim.detailed.contractor",
    anchorDate: input.issuedDate,
    anchorEventKey: "notice_issued",
  });
  if (detailed) generateTaskForDeadline(contract, detailed, "notice_issued");

  const engineerLate = ensureDeadline({
    contract,
    projectId: input.projectId,
    orgId: input.orgId,
    sourceType: "contract_claim",
    sourceId: input.claimId,
    ruleKey: "claim.late_notice.engineer",
    anchorDate: input.issuedDate,
    anchorEventKey: "notice_issued",
  });
  if (engineerLate) generateTaskForDeadline(contract, engineerLate, "notice_issued");
}

export function generateTaskForDeadline(
  contract: ProjectContract,
  deadline: ContractDeadline,
  trigger: string
) {
  const existing = taskForDeadline(contract.project_id, deadline.id);
  if (existing) return;

  const templates = listTaskTemplates(contract.edition_id).filter(
    (t) => t.rule_key === deadline.rule_key && t.trigger_event_key === trigger
  );

  for (const tmpl of templates) {
    if (!matchesOurSide(contract.our_side, tmpl.perspective)) continue;

    const contractualDue = deadline.due_date;
    const targetDue =
      tmpl.target_offset_days != null
        ? addCalendarDays(contractualDue, tmpl.target_offset_days)
        : contractualDue;

    const assignee = assigneeForRole(contract.id, tmpl.owner_role_key);
    const timeBar = deadline.consequence === "time_bar";
    const today = todayIsoAst();

    const task = createTask({
      org_id: deadline.org_id,
      project_id: contract.project_id,
      title: tmpl.title,
      description: `Contractual due ${contractualDue}`,
      priority: timeBar ? "critical" : "high",
      // Recorded after it was due: it can't start later than it finishes.
      start_date: targetDue < today ? targetDue : today,
      end_date: targetDue,
    });

    updateTask(task.id, {
      assignee_id: assignee.id,
      assignee_name: assignee.name,
      checklist: (tmpl.checklist ?? []).map((c) => ({
        id: randomUUID(),
        text: c.text,
        done: false,
      })),
      task_type: tmpl.task_type,
      contract_id: contract.id,
      clause_ref_id: deadline.clause_ref_id ?? null,
      source_type: deadline.source_type,
      source_id: deadline.source_id,
      contract_deadline_id: deadline.id,
      is_time_bar: timeBar,
      owner_role_key: tmpl.owner_role_key ?? null,
      approver_role_key: tmpl.approver_role_key ?? null,
      template_id: tmpl.id,
      auto_generated: true,
      date_locked: timeBar,
    });

    upsertTaskLink({
      id: randomUUID(),
      task_id: task.id,
      entity_type: deadline.source_type,
      entity_id: deadline.source_id,
      relation: "serves",
    });
  }
}