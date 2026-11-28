import { KpiTile } from "@/components/kpi-tile";
import { formatMoney } from "@/lib/format";
import type { ContractExposure } from "@/modules/contracts/exposure";

export function ContractExposurePanel({
  exposure,
}: {
  exposure: ContractExposure;
}) {
  if (!exposure.hasContract) return null;
  const ccy = exposure.currency;
  return (
    <section className="space-y-2" data-slot="fidic-budget-exposure">
      <h3 className="text-sm font-semibold">Contract exposure</h3>
      <p className="text-muted-foreground text-xs">
        Accepted contract amount vs variations, claims (best / likely / worst),
        certified vs paid, retention held.
      </p>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile
          label="Accepted amount"
          value={formatMoney(exposure.acceptedAmount, ccy)}
        />
        <KpiTile
          label="Variations approved / pending"
          value={`${formatMoney(exposure.variationsApproved, ccy)} / ${formatMoney(exposure.variationsPending, ccy)}`}
        />
        <KpiTile
          label="Claims likely (best–worst)"
          value={formatMoney(exposure.claimsLikely, ccy)}
          comparison={
            <span className="text-muted-foreground text-[10px]">
              {formatMoney(exposure.claimsBest, ccy)} –{" "}
              {formatMoney(exposure.claimsWorst, ccy)}
            </span>
          }
        />
        <KpiTile
          label="Certified vs paid"
          value={`${formatMoney(exposure.certified, ccy)} / ${formatMoney(exposure.paid, ccy)}`}
        />
      </div>
    </section>
  );
}
