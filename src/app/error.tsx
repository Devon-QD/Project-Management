"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { HardHat } from "lucide-react";

import { Button } from "@/components/ui/button";
import { APP_NAME } from "@/lib/constants";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <main className="bg-canvas relative flex min-h-dvh flex-col items-center justify-center overflow-hidden px-6 text-center">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_bottom,_rgba(220,38,38,0.12),_transparent_55%)]"
      />
      <div className="relative z-10 max-w-md">
        <div className="bg-secondary text-primary mx-auto mb-6 flex size-14 items-center justify-center rounded-2xl">
          <HardHat className="size-7" aria-hidden />
        </div>
        <h1 className="font-heading text-foreground text-2xl font-semibold">
          Something broke
        </h1>
        <p className="text-muted-foreground mt-2 text-sm">
          {APP_NAME} hit an unexpected error. You can try again — if it keeps
          happening, tell an admin.
        </p>
        {error.digest ? (
          <p className="text-muted-foreground mt-3 font-mono text-xs">
            Ref {error.digest}
          </p>
        ) : null}
        <Button type="button" className="mt-8" onClick={reset}>
          Try again
        </Button>
      </div>
    </main>
  );
}
