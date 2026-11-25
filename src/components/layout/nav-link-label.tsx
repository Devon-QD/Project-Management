"use client";

import { useLinkStatus } from "next/link";

import { cn } from "@/lib/utils";

/** Pending affordance for a Link child (Next useLinkStatus). */
export function NavLinkLabel({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const { pending } = useLinkStatus();
  return (
    <span
      className={cn(
        "motion-safe transition-opacity duration-150",
        pending && "opacity-55",
        className
      )}
    >
      {children}
    </span>
  );
}
