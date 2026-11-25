"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

import { APP_NAME } from "@/lib/constants";

import "./globals.css";

export default function GlobalError({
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
    <html lang="en-TT">
      <body className="flex min-h-dvh items-center justify-center bg-[#F3F4F6] px-6 text-center text-[#1B2635] antialiased">
        <div className="max-w-md">
          <p className="text-sm font-semibold tracking-wide text-[#F26B1D] uppercase">
            {APP_NAME}
          </p>
          <h1 className="mt-2 text-2xl font-bold">Something broke</h1>
          <p className="mt-2 text-sm text-[#64748B]">
            A critical error stopped the app. Try reloading this page.
          </p>
          <button
            type="button"
            onClick={reset}
            className="mt-8 rounded-lg bg-[#F26B1D] px-4 py-2 text-sm font-semibold text-white"
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
