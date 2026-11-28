import type { ContractOurSide, ProjectContract } from "@/modules/contracts/store";

export function changeOrderNoun(contract: ProjectContract | null | undefined) {
  return contract ? "Variation" : "Change order";
}

export function statementNoun(contract: ProjectContract | null | undefined) {
  return contract ? "Statement" : "Payment application";
}

export function defaultViewKey(side: ContractOurSide) {
  if (side === "engineer") return "awaiting_action";
  if (side === "employer") return "payments";
  return "claims";
}

export function landingHref(projectId: string, contract: ProjectContract) {
  const key = contract.default_view_key || defaultViewKey(contract.our_side);
  if (key === "payments") return `/projects/${projectId}/payments`;
  if (key === "awaiting_action") return `/projects/${projectId}/contract?view=awaiting`;
  return `/projects/${projectId}/claims`;
}

export function sideLabel(side: string | null | undefined) {
  if (side === "employer") return "Employer / client";
  if (side === "engineer") return "Engineer / consultant";
  if (side === "contractor") return "Contractor";
  return side ?? "—";
}

export const VARIATION_KINDS = [
  { value: "instruction", label: "Instruction" },
  { value: "contractor_proposal", label: "Contractor proposal" },
  { value: "value_engineering", label: "Value engineering" },
  { value: "provisional_sum", label: "Provisional sum" },
  { value: "daywork", label: "Daywork" },
] as const;

export const SECURITY_KINDS = [
  { value: "performance", label: "Performance security" },
  { value: "advance_payment", label: "Advance payment guarantee" },
  { value: "retention", label: "Retention guarantee" },
  { value: "parent_guarantee", label: "Parent company guarantee" },
  { value: "insurance", label: "Insurance" },
] as const;
