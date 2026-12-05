import Link from "next/link";
import { HardHat } from "lucide-react";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

import { Button } from "@/components/ui/button";
import { APP_NAME } from "@/lib/constants";

export default function NotFound() {
  return (
    <main
      data-testid="not-found"
      className="bg-canvas relative flex min-h-dvh flex-col items-center justify-center overflow-hidden px-6 text-center"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(242,107,29,0.16),_transparent_55%)]"
      />
      <div className="relative z-10 max-w-md">
        <div className="bg-secondary text-primary mx-auto mb-6 flex size-14 items-center justify-center rounded-none">
          <HardHat className="size-7" aria-hidden />
        </div>
        <p className="font-heading text-secondary dark:text-foreground text-6xl font-bold">
          404
        </p>
        <h1 className="font-heading text-foreground mt-3 text-2xl font-semibold">
          Page not found
        </h1>
        <p className="text-muted-foreground mt-2 text-sm">
          That link doesn&apos;t lead anywhere in {APP_NAME}. Head back to the
          portfolio and try again.
        </p>
        <Button
          nativeButton={false}
          render={<Link href="/" />}
          className="mt-8"
        >
          Back to portfolio
        </Button>
      </div>
    </main>
  );
}
