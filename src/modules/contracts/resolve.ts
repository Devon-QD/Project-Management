import {
  getContract,
  listParameters,
  listRules,
  type ContractRule,
  type ProjectContract,
  type ProjectContractParameter,
} from "@/modules/contracts/store";

export type ResolvedRule = {
  rule: ContractRule;
  value: number | null;
  unit: string | null;
  source: "particular_conditions" | "contract_data" | "confirmed_default" | "library";
  parameterId?: string | null;
};

export function resolveRule(
  contract: ProjectContract,
  ruleKey: string,
  atDate?: string | null
): ResolvedRule | null {
  const rules = listRules(contract.edition_id).filter((r) => r.rule_key === ruleKey);
  if (!rules.length) return null;

  const effective = atDate ? atDate.slice(0, 10) : null;
  let rule = rules
    .filter((r) => !effective || !r.effective_from || r.effective_from <= effective)
  [0];
  if (!rule) rule = rules[0]!;

  const params = listParameters(contract.id).filter((p) => p.rule_key === ruleKey);
  const param = pickParameter(params, effective);
  if (param) {
    return {
      rule,
      value: param.value_number ?? rule.value_number ?? null,
      unit: param.unit ?? rule.unit ?? null,
      source: param.source as ResolvedRule["source"],
      parameterId: param.id,
    };
  }

  return {
    rule,
    value: rule.value_number ?? null,
    unit: rule.unit ?? null,
    source: "library",
    parameterId: null,
  };
}

function pickParameter(
  params: ProjectContractParameter[],
  effective: string | null
) {
  const open = params.filter((p) => !p.superseded_by_id);
  if (!open.length) return null;
  if (!effective) return open[0]!;
  const dated = open.filter((p) => !p.effective_from || p.effective_from <= effective);
  return dated[dated.length - 1] ?? open[0]!;
}

export function isDeadlineOurs(
  contract: ProjectContract,
  responsibleSide?: string | null
): boolean {
  if (!responsibleSide) return false;
  if (responsibleSide === contract.our_side) return true;
  if (contract.our_side === "engineer" && responsibleSide === "engineer") return true;
  return false;
}

export function contractForProject(contractId: string) {
  return getContract(contractId);
}