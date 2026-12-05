"use client";

import { useEffect } from "react";

import { ErrorState } from "@/components/error-state";
import { isStaleBuildError } from "@/components/update/stale-build";
import { reportError } from "@/lib/report-error";

/**
 * Segment error UI for authenticated AppShell routes.
 * Parent `(app)/layout` keeps frost sidebar + profile menu; only the
 * main content is replaced (unlike root `app/error.tsx`).
 */
export default function AppSegmentError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    reportError(error);
  }, [error]);

  if (isStaleBuildError(error)) {
    return (
      <div className="p-6">
        <ErrorState
          title="A new version is available"
          description="This page was opened before the last update. Refresh to carry on."
          onRetry={() => window.location.reload()}
          retryLabel="Refresh"
        />
      </div>
    );
  }

  return (
    <div className="p-6">
      <ErrorState
        title="Something broke"
        description={
          error.digest
            ? `Couldn't load this page (ref ${error.digest}). Try again, or go back and open another area.`
            : "Couldn't load this page. Try again, or go back and open another area."
        }
        onRetry={reset}
      />
    </div>
  );
}
