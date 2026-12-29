import { formatIsoDate } from "@/lib/format";
import {
  densePadClass,
  floatHoverClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { calendarDaysBetween, todayIsoAst } from "@/modules/contracts/calendar";
import { humanizeRuleKey } from "@/modules/contracts/contract-register-cards";
import type { ContractDeadline } from "@/modules/contracts/store";

export function AwaitingActionList({
  deadlines,
  empty,
}: {
  deadlines: ContractDeadline[];
  empty: string;
}) {
  const today = todayIsoAst();
  const ours = deadlines
    .filter((d) => d.is_ours && (d.status === "open" || d.status === "missed"))
    .sort((a, b) => a.due_date.localeCompare(b.due_date));

  if (!ours.length) {
    return <p className="text-muted-foreground text-sm">{empty}</p>;
  }

  return (
    <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-slot="fidic-awaiting">
      {ours.map((d) => {
        const left = calendarDaysBetween(today, d.due_date);
        return (
          <li
            key={d.id}
            className={cn(floatSurfaceClass, densePadClass, floatHoverClass, "p-2.5")}
          >
            <p className="text-xs font-medium">{humanizeRuleKey(d.rule_key)}</p>
            <p className="text-muted-foreground mt-1 text-xs tabular-nums">
              Due {formatIsoDate(d.due_date)} · {left < 0 ? "missed" : `${left}d`}
              {d.consequence && d.consequence !== "none" ? ` · ${d.consequence.replace(/_/g, " ")}` : ""}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
