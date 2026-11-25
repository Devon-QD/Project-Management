import { BASE_CURRENCY } from "@/lib/constants";
import { formatMoney } from "@/lib/format";

export { formatMoney };

/** Convert amount using a locked rate to base (SPEC §18). */
export function convert(
  amount: number,
  rateToBase: number,
  options?: { currency?: string }
): { amount: number; currency: string; amount_base: number; rate: number } {
  const currency = options?.currency ?? BASE_CURRENCY;
  const amount_base = Number((amount * rateToBase).toFixed(2));
  return { amount, currency, amount_base, rate: rateToBase };
}
