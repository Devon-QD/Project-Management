import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

type MoneyTextProps = {
  amount: number | string;
  currency?: string;
  compact?: boolean;
  className?: string;
};

export function MoneyText({
  amount,
  currency,
  compact,
  className,
}: MoneyTextProps) {
  return (
    <span className={cn("tabular-nums", className)}>
      {formatMoney(amount, currency, { compact })}
    </span>
  );
}
