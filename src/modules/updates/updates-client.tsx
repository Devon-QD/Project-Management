"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { CheckCircle2, Download, Loader2, RefreshCw, TriangleAlert } from "lucide-react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { densePadClass, floatSurfaceClass } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  checkForUpdatesNowAction,
  installUpdateAction,
} from "@/modules/updates/actions";
import { notesToLines } from "@/modules/updates/release";
import type { UpdateOverview } from "@/modules/updates/store";

const RUNNING = new Set(["queued", "downloading", "installing"]);

function when(iso: string | null | undefined) {
  if (!iso) return "never";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "never"
    : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function size(bytes: number | null) {
  if (!bytes) return null;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

const STATE_TEXT: Record<string, string> = {
  queued: "Waiting for the updater to start (within a minute)…",
  downloading: "Downloading the update…",
  installing:
    "Backing up the database and installing. The app restarts and is offline for a minute or two; this page reconnects by itself.",
};

export function UpdatesClient({ initial }: { initial: UpdateOverview }) {
  const [overview, setOverview] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [checking, startCheck] = useTransition();
  const [installing, startInstall] = useTransition();
  const [offline, setOffline] = useState(false);
  const startedOn = useRef(initial.check.current);

  const { check, updater, status } = overview;
  const running = Boolean(overview.request) || (status ? RUNNING.has(status.state) : false);

  // While an update runs, poll; the app goes away during the install.
  useEffect(() => {
    if (!running) return;
    let stop = false;
    const tick = async () => {
      try {
        const res = await fetch("/api/updates/status", { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const next = (await res.json()) as UpdateOverview;
        if (stop) return;
        setOffline(false);
        // New version answering: reload so the whole app is the new build.
        if (next.check.current !== startedOn.current) {
          window.location.reload();
          return;
        }
        setOverview(next);
      } catch {
        if (!stop) setOffline(true);
      }
    };
    const id = window.setInterval(tick, 4000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [running]);

  const checkNow = () =>
    startCheck(async () => {
      setError(null);
      const r = await checkForUpdatesNowAction();
      if (r.ok) setOverview(r.overview);
      else setError(r.error);
    });

  const install = () =>
    startInstall(async () => {
      if (!check.latest) return;
      setError(null);
      const r = await installUpdateAction(check.latest.version);
      setConfirmOpen(false);
      if (r.ok) setOverview(r.overview);
      else setError(r.error);
    });

  const lines = check.latest ? notesToLines(check.latest.notes) : [];
  const failed = status?.state === "failed" && !running;
  const justDone =
    status?.state === "done" && status.version === check.current && !running;

  return (
    <div className="max-w-2xl space-y-4" data-testid="updates-page">
      <section className={cn(floatSurfaceClass, densePadClass, "space-y-3")}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">
              EdgeProjects {check.current}
            </h2>
            <p className="text-muted-foreground text-sm" data-testid="update-summary">
              {!check.enabled
                ? "Checking for updates is turned off on this install (PM_TU_UPDATE_CHECK)."
                : check.available && check.latest
                  ? `Version ${check.latest.version} is available.`
                  : check.checked_at
                    ? "You have the latest version."
                    : "Not checked yet."}
            </p>
            {check.enabled ? (
              <p className="text-muted-foreground mt-1 text-xs">
                Last checked {when(check.checked_at)}
                {check.error ? ` · ${check.error}` : ""}
              </p>
            ) : null}
          </div>
          {check.enabled ? (
            <Button
              type="button"
              variant="outline"
              onClick={checkNow}
              disabled={checking || running}
              data-testid="update-check-now"
            >
              {checking ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <RefreshCw className="size-4" aria-hidden />
              )}
              Check now
            </Button>
          ) : null}
        </div>

        {justDone ? (
          <p className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="size-4" aria-hidden />
            Updated from {status?.from_version ?? "the previous version"} on {when(status?.at)}.
          </p>
        ) : null}

        {failed ? (
          <div
            className="border-destructive/40 bg-destructive/5 text-destructive rounded-md border p-3 text-sm"
            data-testid="update-failed"
          >
            <p className="flex items-center gap-2 font-medium">
              <TriangleAlert className="size-4" aria-hidden />
              The update to {status?.version} did not finish. This version is still running and
              your data is unchanged.
            </p>
            {status?.message ? (
              <pre className="mt-2 text-xs whitespace-pre-wrap">{status.message}</pre>
            ) : null}
          </div>
        ) : null}

        {error ? (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        ) : null}
      </section>

      {check.available && check.latest ? (
        <section
          className={cn(floatSurfaceClass, densePadClass, "space-y-3")}
          data-testid="update-available"
        >
          <div>
            <h2 className="text-base font-semibold">{check.latest.title}</h2>
            <p className="text-muted-foreground text-xs">
              Version {check.latest.version}
              {check.latest.published_at ? ` · released ${when(check.latest.published_at)}` : ""}
              {size(check.latest.bundle_bytes) ? ` · ${size(check.latest.bundle_bytes)} download` : ""}
            </p>
          </div>
          {lines.length ? (
            <div className="space-y-1.5 text-sm">
              {lines.map((l, i) =>
                l.bullet ? (
                  <p key={i} className="flex gap-2">
                    <span aria-hidden>•</span>
                    <span>{l.text}</span>
                  </p>
                ) : (
                  <p key={i} className="font-medium">
                    {l.text}
                  </p>
                )
              )}
            </div>
          ) : null}

          {running ? (
            <p className="flex items-center gap-2 text-sm" data-testid="update-running">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              {offline
                ? "Installing: the app is restarting…"
                : (STATE_TEXT[status?.state ?? "queued"] ?? STATE_TEXT.queued)}
            </p>
          ) : updater ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                onClick={() => setConfirmOpen(true)}
                disabled={installing}
                data-testid="update-install"
              >
                <Download className="size-4" aria-hidden />
                Install update
              </Button>
              <span className="text-muted-foreground text-xs">
                Nothing installs until you press this.
              </span>
            </div>
          ) : (
            <p className="text-muted-foreground text-sm" data-testid="update-no-updater">
              This machine has no updater, so the update is installed by hand: download the
              bundle from the release page and run its install.sh.
              {check.latest.page_url ? (
                <>
                  {" "}
                  <a
                    href={check.latest.page_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-2"
                  >
                    Open the release
                  </a>
                </>
              ) : null}
            </p>
          )}
        </section>
      ) : null}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Install EdgeProjects ${check.latest?.version ?? ""}?`}
        description="The database is backed up first. The app then restarts and is offline for a minute or two, so tell people before you start. Settings, people and projects are kept."
        confirmLabel="Install update"
        onConfirm={install}
        loading={installing}
      />
    </div>
  );
}
