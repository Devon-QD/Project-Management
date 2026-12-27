"use client";

import { useEffect } from "react";
import { toast } from "sonner";

import { APP_NAME, APP_VERSION } from "@/lib/constants";

import {
  NOT_SAVED_TEXT,
  NOT_SAVED_TITLE,
  isNotSavedError,
} from "@/lib/persistence/not-saved";

import { isStaleBuildError } from "./stale-build";

const CHECK_EVERY_MS = 5 * 60_000;
const TOAST_ID = "app-update";
const NOT_SAVED_TOAST_ID = "not-saved";

/**
 * After a deploy, tabs opened on the old build can no longer save (their
 * server actions are gone). Check the server's version when the tab comes
 * back into view, every few minutes, and when a save fails that way, then
 * offer a one-click refresh.
 */
export function UpdateNotice() {
  useEffect(() => {
    let shown = false;
    let lastCheck = 0;

    function show() {
      if (shown) return;
      shown = true;
      toast.info(`A new version of ${APP_NAME} is available`, {
        id: TOAST_ID,
        description: "Refresh to load it. Changes you saved are kept.",
        duration: Infinity,
        action: { label: "Refresh", onClick: () => window.location.reload() },
      });
    }

    async function check(force = false) {
      if (shown || document.visibilityState !== "visible") return;
      const now = Date.now();
      if (!force && now - lastCheck < 30_000) return;
      lastCheck = now;
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        if (!res.ok) return;
        const body = (await res.json()) as { version?: string };
        if (body.version && body.version !== APP_VERSION) show();
      } catch {
        /* offline or restarting: try again later */
      }
    }

    function onRejection(e: PromiseRejectionEvent) {
      if (isStaleBuildError(e.reason)) void check(true);
      if (isNotSavedError(e.reason)) {
        toast.error(NOT_SAVED_TITLE, {
          id: NOT_SAVED_TOAST_ID,
          description: NOT_SAVED_TEXT,
          duration: Infinity,
        });
      }
    }

    const timer = window.setInterval(() => void check(), CHECK_EVERY_MS);
    const onVisible = () => void check();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  return null;
}
