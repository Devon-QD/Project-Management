import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";
import { CONTROL_H, CONTROL_RADIUS } from "@/lib/control-styles";

const selectVariants = cva(
  [
    "border-input text-foreground w-full min-w-0 appearance-none border bg-transparent",
    "bg-[length:0.75rem] bg-[right_0.625rem_center] bg-no-repeat",
    "text-base transition-colors outline-none md:text-sm",
    "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-3",
    "disabled:bg-input/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
    "aria-invalid:border-destructive aria-invalid:ring-destructive/20 aria-invalid:ring-3",
    "dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
    CONTROL_RADIUS,
    // Inline SVG chevron (currentColor)
    "bg-[url('data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2212%22 height=%2212%22 fill=%22none%22 stroke=%22%23475569%22 stroke-width=%221.5%22 stroke-linecap=%22round%22 stroke-linejoin=%22round%22%3E%3Cpath d=%22m3 4.5 3 3 3-3%22/%3E%3C/svg%3E')]",
  ].join(" "),
  {
    variants: {
      size: {
        default: `${CONTROL_H} pl-2.5 pr-8`,
        sm: "h-7 pl-2 pr-7 text-[0.8rem]",
        lg: "h-9 pl-2.5 pr-8",
      },
    },
    defaultVariants: {
      size: "default",
    },
  }
);

function Select({
  className,
  size = "default",
  ...props
}: Omit<React.ComponentProps<"select">, "size"> &
  VariantProps<typeof selectVariants>) {
  return (
    <select
      data-slot="select"
      className={cn(selectVariants({ size }), className)}
      {...props}
    />
  );
}

export { Select, selectVariants };
