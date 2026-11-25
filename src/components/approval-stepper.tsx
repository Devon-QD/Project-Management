import { Check, Circle } from "lucide-react";

import { cn } from "@/lib/utils";

export type ApprovalStep = {
  id: string;
  label: string;
  status: "complete" | "current" | "upcoming";
  actor?: string;
};

type ApprovalStepperProps = {
  steps: ApprovalStep[];
  className?: string;
};

export function ApprovalStepper({ steps, className }: ApprovalStepperProps) {
  return (
    <ol className={cn("flex flex-col gap-0", className)}>
      {steps.map((step, index) => {
        const isLast = index === steps.length - 1;
        return (
          <li key={step.id} className="flex gap-3">
            <div className="flex flex-col items-center">
              <span
                className={cn(
                  "flex size-7 items-center justify-center rounded-full border-2",
                  step.status === "complete" &&
                    "border-health-on-track bg-health-on-track text-white",
                  step.status === "current" &&
                    "border-primary bg-primary/10 text-primary",
                  step.status === "upcoming" &&
                    "border-border bg-card text-muted-foreground"
                )}
              >
                {step.status === "complete" ? (
                  <Check className="size-3.5" aria-hidden />
                ) : (
                  <Circle className="size-2.5 fill-current" aria-hidden />
                )}
              </span>
              {!isLast && (
                <span
                  className={cn(
                    "my-1 min-h-6 w-0.5 flex-1",
                    step.status === "complete"
                      ? "bg-health-on-track"
                      : "bg-border"
                  )}
                  aria-hidden
                />
              )}
            </div>
            <div className={cn("pb-4", isLast && "pb-0")}>
              <p className="text-foreground text-sm font-medium">
                {step.label}
              </p>
              {step.actor ? (
                <p className="text-muted-foreground text-xs">{step.actor}</p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
