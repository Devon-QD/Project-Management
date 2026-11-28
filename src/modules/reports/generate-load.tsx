"use client";

import { useEffect, useRef, useState } from "react";

import {
  idleLoad,
  LoadProgressDialog,
  useLoadProgressTick,
  type LoadProgressState,
} from "@/components/load-progress-dialog";
import {
  GENERATE_LOAD_CAP,
  generateDescription,
  generateStatusLine,
  PDF_LOAD_CAP,
  pdfDescription,
  pdfStatusLine,
  type GeneratePhase,
  type GenerateProgressSummary,
  type PdfPhase,
} from "@/modules/reports/generate-progress";

const GENERATE_ADVANCE: { phase: GeneratePhase; afterMs: number }[] = [
  { phase: "schedule", afterMs: 450 },
  { phase: "modules", afterMs: 950 },
  { phase: "narrative", afterMs: 1500 },
];

export function pause(ms: number) {
  return new Promise<void>((r) => window.setTimeout(r, ms));
}

export function useGenerateLoad() {
  const [load, setLoad] = useState<LoadProgressState<GeneratePhase>>(() =>
    idleLoad("project")
  );
  const summaryRef = useRef<GenerateProgressSummary | null>(null);
  const cancelledRef = useRef(false);
  const canCancelRef = useRef(true);
  useLoadProgressTick(load, GENERATE_LOAD_CAP, setLoad);

  useEffect(() => {
    if (!load.open || !load.canCancel) return;
    const timers = GENERATE_ADVANCE.map(({ phase, afterMs }) =>
      window.setTimeout(() => {
        setLoad((cur) => {
          if (!cur.open || !cur.canCancel) return cur;
          return {
            ...cur,
            phase,
            pct: Math.max(cur.pct, GENERATE_LOAD_CAP[phase] - 16),
            status: generateStatusLine(phase, summaryRef.current),
          };
        });
      }, afterMs)
    );
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [load.open, load.canCancel]);

  function begin() {
    cancelledRef.current = false;
    canCancelRef.current = true;
    summaryRef.current = null;
    setLoad({
      open: true,
      phase: "project",
      pct: 4,
      status: generateStatusLine("project", null),
      canCancel: true,
    });
  }

  function cancel() {
    if (!canCancelRef.current) return;
    cancelledRef.current = true;
    setLoad(idleLoad("project"));
  }

  function fail() {
    setLoad(idleLoad("project"));
  }

  function lockWrite(phase: "save" | "email", summary: GenerateProgressSummary) {
    canCancelRef.current = false;
    summaryRef.current = summary;
    setLoad({
      open: true,
      phase,
      pct: Math.max(90, GENERATE_LOAD_CAP[phase] - 4),
      status: generateStatusLine(phase, summary),
      canCancel: false,
    });
  }

  function showCounts(summary: GenerateProgressSummary) {
    summaryRef.current = summary;
    setLoad((cur) => ({
      ...cur,
      open: true,
      phase: "schedule",
      pct: Math.max(cur.pct, 92),
      status: generateStatusLine("schedule", summary),
      canCancel: true,
    }));
  }

  function close() {
    setLoad(idleLoad("project"));
  }

  const modal = (
    <LoadProgressDialog
      open={load.open}
      status={load.status}
      description={generateDescription(load.phase)}
      pct={load.pct}
      canCancel={load.canCancel}
      onCancel={cancel}
      label="Generate progress"
      marker="generate"
    />
  );

  return { load, cancelledRef, begin, cancel, fail, lockWrite, showCounts, close, modal };
}

export function usePdfLoad() {
  const [load, setLoad] = useState<LoadProgressState<PdfPhase>>(() => idleLoad("opening"));
  const cancelledRef = useRef(false);
  const canCancelRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  useLoadProgressTick(load, PDF_LOAD_CAP, setLoad);

  useEffect(() => {
    if (!load.open || !load.canCancel) return;
    const t = window.setTimeout(() => {
      setLoad((cur) => {
        if (!cur.open || !cur.canCancel || cur.phase !== "opening") return cur;
        return {
          ...cur,
          phase: "rendering",
          pct: Math.max(cur.pct, 24),
          status: pdfStatusLine("rendering"),
        };
      });
    }, 500);
    return () => window.clearTimeout(t);
  }, [load.open, load.canCancel]);

  function begin() {
    cancelledRef.current = false;
    canCancelRef.current = true;
    abortRef.current?.abort();
    abortRef.current = new AbortController();
    setLoad({
      open: true,
      phase: "opening",
      pct: 4,
      status: pdfStatusLine("opening"),
      canCancel: true,
    });
  }

  function cancel() {
    if (!canCancelRef.current) return;
    cancelledRef.current = true;
    abortRef.current?.abort();
    setLoad(idleLoad("opening"));
  }

  function fail() {
    abortRef.current = null;
    setLoad(idleLoad("opening"));
  }

  function lockWrite() {
    canCancelRef.current = false;
    setLoad({
      open: true,
      phase: "writing",
      pct: 94,
      status: pdfStatusLine("writing"),
      canCancel: false,
    });
  }

  function close() {
    abortRef.current = null;
    setLoad(idleLoad("opening"));
  }

  const modal = (
    <LoadProgressDialog
      open={load.open}
      status={load.status}
      description={pdfDescription(load.phase)}
      pct={load.pct}
      canCancel={load.canCancel}
      onCancel={cancel}
      label="PDF progress"
      marker="generate"
    />
  );

  return { load, cancelledRef, abortRef, begin, cancel, fail, lockWrite, close, modal };
}
