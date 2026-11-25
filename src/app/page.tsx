import { HardHat } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  APP_DESCRIPTION,
  APP_NAME,
  BASE_CURRENCY,
  TIMEZONE,
} from "@/lib/constants";

export default function Home() {
  return (
    <main className="bg-canvas relative flex min-h-screen flex-col overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_rgba(242,107,29,0.18),_transparent_55%),radial-gradient(ellipse_at_bottom_left,_rgba(37,99,235,0.12),_transparent_50%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 [background-image:linear-gradient(to_right,#1b263512_1px,transparent_1px),linear-gradient(to_bottom,#1b263512_1px,transparent_1px)] [background-size:48px_48px] opacity-[0.35]"
      />

      <div className="relative z-10 flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
        <div className="bg-secondary text-primary shadow-secondary/20 mb-8 flex size-16 items-center justify-center rounded-2xl shadow-lg">
          <HardHat className="size-8" aria-hidden />
        </div>

        <p className="font-heading text-secondary text-5xl font-bold tracking-tight sm:text-6xl md:text-7xl">
          {APP_NAME}
        </p>

        <h1 className="text-secondary/90 mt-4 max-w-xl text-lg font-medium sm:text-xl">
          Construction project management
        </h1>

        <p className="text-muted-foreground mt-3 max-w-md text-sm leading-relaxed sm:text-base">
          {APP_DESCRIPTION}
        </p>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Button size="lg" className="font-semibold">
            Phase 0.1 ready
          </Button>
          <Button size="lg" variant="outline" className="border-secondary/20">
            Docs in /docs/SPEC.md
          </Button>
        </div>

        <p className="text-muted-foreground mt-10 text-xs tabular-nums">
          Base currency {BASE_CURRENCY} · {TIMEZONE}
        </p>
      </div>
    </main>
  );
}
