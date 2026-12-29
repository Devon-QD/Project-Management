"use client";

import { Download, FileText, Printer, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { acquireLiveHold } from "@/components/live/live-hold";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  commitPreparedReportAction,
  discardPreparedReportAction,
  prepareProjectReportAction,
  prepareRegenerateReportAction,
} from "@/modules/reports/actions";
import { csvTablesFor } from "@/modules/reports/coverage";
import { pause, useGenerateLoad, usePdfLoad } from "@/modules/reports/generate-load";
import type { ProjectReportData } from "@/modules/reports/types";

/** Keep hold across navigation until ReportTextEditor (or timeout) takes over. */
const GENERATE_HOLD_GRACE_MS = 2500;

const DAY = 86_400_000;
const iso = (d: number) => new Date(d * DAY).toISOString().slice(0, 10);
const dayOf = (s: string) => Math.floor(Date.parse(`${s}T00:00:00Z`) / DAY);

function todayAst() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Port_of_Spain",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function presets(projectStart: string | null) {
  const t = dayOf(todayAst());
  const monday = t - ((((t + 3) % 7) + 7) % 7);
  const [y, m] = todayAst().split("-").map(Number) as [number, number];
  const monthStart = dayOf(`${y}-${String(m).padStart(2, "0")}-01`);
  const prevMonthStart = dayOf(new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10));
  const list: { key: string; label: string; from: string; to: string }[] = [
    { key: "this-week", label: "This week", from: iso(monday), to: iso(monday + 6) },
    { key: "last-week", label: "Last week", from: iso(monday - 7), to: iso(monday - 1) },
    { key: "this-month", label: "This month", from: iso(monthStart), to: iso(t) },
    { key: "last-month", label: "Last month", from: iso(prevMonthStart), to: iso(monthStart - 1) },
  ];
  if (projectStart && dayOf(projectStart) <= t)
    list.push({ key: "to-date", label: "Project to date", from: projectStart, to: iso(t) });
  return list;
}

export function ReportGenerateForm({
  projectId,
  projectStart,
  defaultFrom,
  defaultTo,
}: {
  projectId: string;
  projectStart: string | null;
  defaultFrom: string;
  defaultTo: string;
}) {
  const router = useRouter();
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const [err, setErr] = useState<string | null>(null);
  // Local pending — useTransition + router.push flashes projects/[id]/loading.tsx.
  const [pending, setPending] = useState(false);
  const gen = useGenerateLoad();
  const opts = presets(projectStart);

  return (
    <>
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        setErr(null);
        setPending(true);
        gen.begin();
        const release = acquireLiveHold();
        let released = false;
        const releaseNow = () => {
          if (released) return;
          released = true;
          release();
        };
        void (async () => {
          try {
            const res = await prepareProjectReportAction(projectId, { from, to });
            if (gen.cancelledRef.current) {
              if (res.ok) await discardPreparedReportAction(res.token);
              releaseNow();
              return;
            }
            if (!res.ok) {
              gen.fail();
              setErr(res.error);
              releaseNow();
              return;
            }
            gen.showCounts(res.progress);
            await pause(280);
            if (gen.cancelledRef.current) {
              await discardPreparedReportAction(res.token);
              releaseNow();
              return;
            }
            gen.lockWrite("save", res.progress);
            const committed = await commitPreparedReportAction(res.token);
            if (!committed.ok) {
              gen.fail();
              setErr(committed.error);
              releaseNow();
              return;
            }
            gen.close();
            // Hold through navigation; editor acquires its own hold when canEdit.
            window.setTimeout(releaseNow, GENERATE_HOLD_GRACE_MS);
            void router.push(`/projects/${projectId}/reports?run=${committed.runId}`);
          } catch {
            releaseNow();
            gen.fail();
            setErr("Could not generate report");
          } finally {
            setPending(false);
          }
        })();
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="rpt-preset" className="text-xs">
          Period
        </Label>
        <Select
          id="rpt-preset"
          className="w-40"
          value={opts.find((o) => o.from === from && o.to === to)?.key ?? "custom"}
          onChange={(e) => {
            const p = opts.find((o) => o.key === e.target.value);
            if (p) {
              setFrom(p.from);
              setTo(p.to);
            }
          }}
        >
          {opts.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
          <option value="custom">Custom</option>
        </Select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="rpt-from" className="text-xs">
          From
        </Label>
        <Input
          id="rpt-from"
          type="date"
          value={from}
          max={to}
          onChange={(e) => setFrom(e.target.value)}
          className="w-40 rounded-md"
          required
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="rpt-to" className="text-xs">
          To
        </Label>
        <Input
          id="rpt-to"
          type="date"
          value={to}
          min={from}
          onChange={(e) => setTo(e.target.value)}
          className="w-40 rounded-md"
          required
        />
      </div>
      <Button type="submit" disabled={pending} className="rounded-md" data-generate-report>
        <FileText aria-hidden />
        {pending ? "Generating…" : "Generate report"}
      </Button>
      {err ? (
        <p role="alert" className="text-health-delayed w-full text-sm">
          {err}
        </p>
      ) : null}
    </form>
    {gen.modal}
    </>
  );
}

function filenameFromDisposition(header: string | null, fallback: string) {
  if (!header) return fallback;
  const star = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      return star[1];
    }
  }
  const plain = header.match(/filename="([^"]+)"/i) ?? header.match(/filename=([^;]+)/i);
  return plain?.[1]?.trim() || fallback;
}

export function ReportRunActions({
  projectId,
  runId,
  canRegenerate,
  data,
}: {
  projectId: string;
  runId: string;
  canRegenerate: boolean;
  data?: ProjectReportData | null;
}) {
  const router = useRouter();
  const [paper, setPaper] = useState<"a4" | "letter">("a4");
  const [part, setPart] = useState<"report" | "all" | "appendix">("report");
  const csvTables = data ? csvTablesFor(data) : [];
  const [table, setTable] = useState<string>(csvTables[0]?.key ?? "tasks");
  const [pending, setPending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const gen = useGenerateLoad();
  const pdf = usePdfLoad();
  const outline = cn(buttonVariants({ variant: "outline" }), "rounded-md");

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        aria-label="Paper size"
        className="w-28"
        value={paper}
        onChange={(e) => setPaper(e.target.value as "a4" | "letter")}
      >
        <option value="a4">A4</option>
        <option value="letter">Letter</option>
      </Select>
      <Select
        aria-label="What to print"
        className="w-52"
        value={part}
        onChange={(e) => setPart(e.target.value as "report" | "all" | "appendix")}
      >
        <option value="report">Report</option>
        <option value="all">Report and appendix</option>
        <option value="appendix">Appendix only</option>
      </Select>
      <a
        className={outline}
        href={`/print/reports/${runId}?paper=${paper}&part=${part}&autoprint=1`}
        target="_blank"
        rel="noopener"
      >
        <Printer aria-hidden className="size-4" />
        Print
      </a>
      <Button
        type="button"
        variant="outline"
        className="rounded-md"
        disabled={pdf.load.open}
        data-generate-pdf
        onClick={() => {
          setErr(null);
          pdf.begin();
          const signal = pdf.abortRef.current?.signal;
          void (async () => {
            try {
              const res = await fetch(
                `/api/reports/runs/${runId}/pdf?paper=${paper}&part=${part}`,
                { signal }
              );
              if (pdf.cancelledRef.current) return;
              if (!res.ok) {
                const body = (await res.json().catch(() => null)) as { error?: string } | null;
                pdf.fail();
                setErr(body?.error ?? "Could not generate PDF");
                return;
              }
              pdf.lockWrite();
              const blob = await res.blob();
              if (pdf.cancelledRef.current) return;
              const name = filenameFromDisposition(
                res.headers.get("content-disposition"),
                `report-${paper}.pdf`
              );
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = name;
              a.click();
              URL.revokeObjectURL(a.href);
              pdf.close();
            } catch (e) {
              if (pdf.cancelledRef.current) return;
              if (e instanceof DOMException && e.name === "AbortError") return;
              pdf.fail();
              setErr("Could not generate PDF");
            }
          })();
        }}
      >
        <Download aria-hidden className="size-4" />
        PDF
      </Button>
      {csvTables.length ? (
        <>
      <Select
        aria-label="CSV table"
        className="w-52"
        value={csvTables.some((t) => t.key === table) ? table : csvTables[0]!.key}
        onChange={(e) => setTable(e.target.value)}
      >
        {csvTables.map((t) => (
          <option key={t.key} value={t.key}>
            {t.label}
          </option>
        ))}
      </Select>
      <a
        className={outline}
        href={`/api/reports/runs/${runId}/csv?table=${csvTables.some((t) => t.key === table) ? table : csvTables[0]!.key}`}
        download
      >
        <Download aria-hidden className="size-4" />
        CSV
      </a>
        </>
      ) : null}
      {canRegenerate ? (
        <Button
          type="button"
          variant="outline"
          className="rounded-md"
          disabled={pending}
          data-generate-regenerate
          onClick={() => {
            setErr(null);
            setPending(true);
            gen.begin();
            const release = acquireLiveHold();
            let released = false;
            const releaseNow = () => {
              if (released) return;
              released = true;
              release();
            };
            void (async () => {
              try {
                const res = await prepareRegenerateReportAction(runId);
                if (gen.cancelledRef.current) {
                  if (res.ok) await discardPreparedReportAction(res.token);
                  releaseNow();
                  return;
                }
                if (!res.ok) {
                  gen.fail();
                  setErr(res.error);
                  releaseNow();
                  return;
                }
                gen.showCounts(res.progress);
                await pause(280);
                if (gen.cancelledRef.current) {
                  await discardPreparedReportAction(res.token);
                  releaseNow();
                  return;
                }
                gen.lockWrite("save", res.progress);
                const committed = await commitPreparedReportAction(res.token);
                if (!committed.ok) {
                  gen.fail();
                  setErr(committed.error);
                  releaseNow();
                  return;
                }
                gen.close();
                window.setTimeout(releaseNow, GENERATE_HOLD_GRACE_MS);
                void router.push(`/projects/${projectId}/reports?run=${committed.runId}`);
              } catch {
                releaseNow();
                gen.fail();
                setErr("Could not regenerate report");
              } finally {
                setPending(false);
              }
            })();
          }}
        >
          <RefreshCw aria-hidden className={pending ? "animate-spin" : ""} />
          Regenerate
        </Button>
      ) : null}
      {err ? <span className="text-health-delayed text-sm">{err}</span> : null}
      {gen.modal}
      {pdf.modal}
    </div>
  );
}
