import { calendarDaysBetween, todayIsoAst } from "@/modules/contracts/calendar";
import { contractExposure } from "@/modules/contracts/exposure";
import { currentTimeForCompletion } from "@/modules/contracts/money";
import { landingHref } from "@/modules/contracts/vocabulary";
import {
  getPrimaryContract,
  listClaims,
  listProjectDeadlines,
  type ContractDeadline,
} from "@/modules/contracts/store";

export type ContractHealth = {
  hasContract: boolean;
  ourSide?: string;
  nextOurs: ContractDeadline[];
  nextTheirs: ContractDeadline[];
  claimsAtRisk: number;
  daysToCompletion: number | null;
  certified?: number;
  paid?: number;
  landingHref?: string;
};

export function contractHealth(projectId: string): ContractHealth {
  const contract = getPrimaryContract(projectId);
  if (!contract) {
    return {
      hasContract: false,
      nextOurs: [],
      nextTheirs: [],
      claimsAtRisk: 0,
      daysToCompletion: null,
    };
  }

  const today = todayIsoAst();
  const deadlines = listProjectDeadlines(projectId)
    .filter((d) => d.status === "open" || d.status === "missed")
    .sort((a, b) => a.due_date.localeCompare(b.due_date));

  const nextOurs = deadlines.filter((d) => d.is_ours).slice(0, 5);
  const nextTheirs = deadlines.filter((d) => !d.is_ours).slice(0, 5);

  const claims = listClaims(projectId, contract.id);
  const claimsAtRisk = claims.filter((c) =>
    deadlines.some(
      (d) =>
        d.source_id === c.id &&
        d.is_ours &&
        d.consequence === "time_bar" &&
        (d.status === "open" || d.status === "missed")
    )
  ).length;

  const tfc = currentTimeForCompletion(contract);
  const daysToCompletion = tfc.currentDate
    ? calendarDaysBetween(today, tfc.currentDate)
    : null;
  const money = contractExposure(contract.project_id);

  return {
    hasContract: true,
    ourSide: contract.our_side,
    nextOurs,
    nextTheirs,
    claimsAtRisk,
    daysToCompletion,
    certified: money.certified,
    paid: money.paid,
    landingHref: landingHref(contract.project_id, contract),
  };
}