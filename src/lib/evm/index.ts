/** Earned value metrics (Appendix D style). All amounts in base TT$. */

export type EvmInput = {
  bac: number; // budget at completion (revised)
  pv: number; // planned value
  ev: number; // earned value
  ac: number; // actual cost
};

export type EvmResult = {
  bac: number;
  pv: number;
  ev: number;
  ac: number;
  cv: number;
  sv: number;
  cpi: number;
  spi: number;
  eac: number;
  etc: number;
  vac: number;
};

export function computeEvm(input: EvmInput): EvmResult {
  const { bac, pv, ev, ac } = input;
  const cv = ev - ac;
  const sv = ev - pv;
  const cpi = ac === 0 ? 1 : ev / ac;
  const spi = pv === 0 ? 1 : ev / pv;
  const eac = cpi === 0 ? bac : bac / cpi;
  const etc = eac - ac;
  const vac = bac - eac;
  return { bac, pv, ev, ac, cv, sv, cpi, spi, eac, etc, vac };
}

/**
 * To-complete performance index: the CPI the remaining work needs to finish
 * on budget, (BAC − EV) ÷ (BAC − AC). Above 1.00 = it must go better than
 * budgeted. Null when there is no budget, no work left, or no budget left
 * (it can't be met at any efficiency).
 */
export function tcpi({ bac, ev, ac }: Pick<EvmInput, "bac" | "ev" | "ac">): number | null {
  const work = bac - ev;
  const funds = bac - ac;
  if (!(bac > 0) || work <= 0.005 || funds <= 0.005) return null;
  return work / funds;
}

export function estimatePv(bac: number, pctTimeElapsed: number) {
  return bac * Math.min(1, Math.max(0, pctTimeElapsed));
}

export function estimateEv(bac: number, pctComplete: number) {
  return bac * Math.min(1, Math.max(0, pctComplete / 100));
}
