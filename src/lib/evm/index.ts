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

export function estimatePv(bac: number, pctTimeElapsed: number) {
  return bac * Math.min(1, Math.max(0, pctTimeElapsed));
}

export function estimateEv(bac: number, pctComplete: number) {
  return bac * Math.min(1, Math.max(0, pctComplete / 100));
}
