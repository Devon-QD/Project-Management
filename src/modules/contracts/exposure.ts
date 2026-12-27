import { listChangeOrders } from "@/modules/field-control/store";
import {
  certificateNetDue,
  getPrimaryContract,
  listCertificates,
  listClaims,
  listCompletionDates,
  type ProjectContract,
} from "@/modules/contracts/store";
import { currentTimeForCompletion } from "@/modules/contracts/money";

export type ContractExposure = {
  hasContract: boolean;
  ourSide?: string;
  acceptedAmount: number;
  currency: string;
  variationsApproved: number;
  variationsPending: number;
  claimsBest: number;
  claimsLikely: number;
  claimsWorst: number;
  retentionHeld: number;
  certified: number;
  paid: number;
  unpaidCertified: number;
  eotDaysGranted: number;
  currentCompletion: string | null;
  delayDamagesDeducted: number;
};

export function contractExposure(projectId: string): ContractExposure {
  const contract = getPrimaryContract(projectId);
  if (!contract) {
    return emptyExposure();
  }
  return exposureFor(contract);
}

function emptyExposure(): ContractExposure {
  return {
    hasContract: false,
    acceptedAmount: 0,
    currency: "TTD",
    variationsApproved: 0,
    variationsPending: 0,
    claimsBest: 0,
    claimsLikely: 0,
    claimsWorst: 0,
    retentionHeld: 0,
    certified: 0,
    paid: 0,
    unpaidCertified: 0,
    eotDaysGranted: 0,
    currentCompletion: null,
    delayDamagesDeducted: 0,
  };
}

function exposureFor(contract: ProjectContract): ContractExposure {
  const cos = listChangeOrders(contract.project_id).filter(
    (c) => !c.contract_id || c.contract_id === contract.id
  );
  const variationsApproved = cos
    .filter((c) => c.status === "approved" || c.status === "executed")
    .reduce((s, c) => s + c.amount_base, 0);
  const variationsPending = cos
    .filter((c) => c.status === "pending" || c.status === "draft")
    .reduce((s, c) => s + c.amount_base, 0);

  const claims = listClaims(contract.project_id, contract.id);
  const openClaims = claims.filter(
    (c) => c.status !== "withdrawn" && c.status !== "rejected" && c.status !== "time_barred" && c.status !== "lapsed"
  );
  // An agreed claim is worth what was agreed, whatever was asked for.
  const claimsWorst = openClaims.reduce(
    (s, c) => s + (c.agreed_amount_base ?? c.claimed_amount_base ?? 0),
    0
  );
  const claimsBest = openClaims.reduce((s, c) => s + (c.agreed_amount_base ?? 0), 0);
  const claimsLikely = openClaims.reduce((s, c) => {
    const agreed = c.agreed_amount_base;
    const claimed = c.claimed_amount_base ?? 0;
    return s + (agreed != null ? agreed : claimed * 0.5);
  }, 0);

  const certs = listCertificates(contract.project_id, contract.id);
  const certified = certs
    .filter((c) => c.status === "certified" || c.status === "paid")
    .reduce((s, c) => s + certificateNetDue(c), 0);
  const paid = certs
    .filter((c) => c.status === "paid")
    .reduce((s, c) => s + (c.paid_amount_base ?? 0), 0);
  const retentionHeld = certs
    .filter((c) => c.status === "certified" || c.status === "paid")
    .reduce((s, c) => s + c.retention_base, 0);
  const delayDamagesDeducted = certs.reduce((s, c) => s + c.delay_damages_base, 0);
  const tfc = currentTimeForCompletion(contract);
  const eotDaysGranted = listCompletionDates(contract.id).reduce(
    (s, r) => s + r.days_granted,
    0
  );

  return {
    hasContract: true,
    ourSide: contract.our_side,
    acceptedAmount: contract.accepted_contract_amount ?? 0,
    currency: contract.currency ?? "TTD",
    variationsApproved,
    variationsPending,
    claimsBest,
    claimsLikely,
    claimsWorst,
    retentionHeld,
    certified,
    paid,
    unpaidCertified: Math.max(0, certified - paid),
    eotDaysGranted,
    currentCompletion: tfc.currentDate,
    delayDamagesDeducted,
  };
}
