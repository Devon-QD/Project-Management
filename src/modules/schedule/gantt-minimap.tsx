"use client";

/**
 * Timeline minimap (1.25.0): the whole programme in one strip on the second
 * screen, with the part on screen outlined. Click or drag to go there.
 *
 * Drawn on a canvas (one fill per bar, a few ms for 25,000 rows), and drawn
 * again only when the bars, the size or the theme change, never on scroll:
 * scrolling moves only the outline, straight through its style. A hidden
 * window does not draw at all until it is shown again.
 */
import { memo, useCallback, useEffect, useRef, type RefObject } from "react";

import { cn } from "@/lib/utils";
import styles from "@/modules/schedule/gantt.module.css";

/** One row's bar (null: a row without dates, such as a group heading). */
export type MinimapBar = {
  start: number;
  end: number;
  tone: "task" | "critical" | "summary" | "milestone" | "done";
};

type Props = {
  bars: readonly (MinimapBar | null)[];
  rangeStart: number;
  rangeEnd: number;
  today: number;
  /** The chart pane the minimap steers. */
  pane: RefObject<HTMLDivElement | null>;
  rowH: number;
  /** Height of the sticky timeline header inside the pane. */
  headH: number;
  /** Changes whenever the timeline's width or the row count changes. */
  layoutKey: string;
  height?: number;
};

const TONE_VAR: Record<MinimapBar["tone"], string> = {
  task: "--primary",
  critical: "--health-delayed",
  summary: "--foreground",
  milestone: "--primary",
  done: "--health-on-track",
};

function readColor(probe: HTMLElement, cssVar: string, fallback: string) {
  probe.style.color = `var(${cssVar}, ${fallback})`;
  return getComputedStyle(probe).color || fallback;
}

export const GanttMinimap = memo(function GanttMinimap({
  bars,
  rangeStart,
  rangeEnd,
  today,
  pane,
  rowH,
  headH,
  layoutKey,
  height = 64,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLSpanElement>(null);
  const dirtyRef = useRef(true);
  const days = Math.max(1, rangeEnd - rangeStart + 1);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    const probe = probeRef.current;
    if (!canvas || !wrap || !probe) return;
    if (document.visibilityState !== "visible") {
      dirtyRef.current = true;
      return;
    }
    dirtyRef.current = false;
    const w = Math.max(1, wrap.clientWidth);
    const h = height;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const total = Math.max(1, bars.length);
    const rowPx = h / total;
    const barH = Math.max(1 / dpr, Math.min(4, rowPx * 0.7));
    const sx = w / days;
    // One pass per tone keeps fill changes to five.
    for (const tone of ["summary", "task", "done", "critical", "milestone"] as const) {
      ctx.fillStyle = readColor(probe, TONE_VAR[tone], "#888");
      ctx.globalAlpha = tone === "summary" ? 0.35 : tone === "task" ? 0.75 : 0.95;
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        if (!b || b.tone !== tone) continue;
        const x0 = (b.start - rangeStart) * sx;
        const bw = Math.max(1 / dpr, (b.end - b.start + 1) * sx);
        ctx.fillRect(x0, i * rowPx + (rowPx - barH) / 2, bw, barH);
      }
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = readColor(probe, "--primary", "#2563eb");
    ctx.fillRect(Math.round((today - rangeStart + 0.5) * sx), 0, 1, h);
  }, [bars, rangeStart, days, today, height]);

  /** Outline the part of the chart on screen (style only; no React render). */
  const placeView = useCallback(() => {
    const el = pane.current;
    const wrap = wrapRef.current;
    const view = viewRef.current;
    if (!el || !wrap || !view) return;
    const w = wrap.clientWidth;
    const sw = Math.max(1, el.scrollWidth);
    const bodyH = Math.max(1, bars.length * rowH);
    const visH = Math.max(0, el.clientHeight - headH);
    const left = (el.scrollLeft / sw) * w;
    const width = Math.max(6, (el.clientWidth / sw) * w);
    const top = (el.scrollTop / bodyH) * height;
    const vh = Math.max(4, Math.min(height, (visH / bodyH) * height));
    view.style.transform = `translate(${left}px, ${Math.min(height - vh, top)}px)`;
    view.style.width = `${Math.min(w, width)}px`;
    view.style.height = `${vh}px`;
  }, [pane, bars.length, rowH, headH, height]);

  useEffect(() => {
    draw();
    placeView();
  }, [draw, placeView, layoutKey]);

  useEffect(() => {
    const wrap = wrapRef.current;
    const el = pane.current;
    if (!wrap) return;
    let raf: number | null = null;
    const onScroll = () => {
      if (raf != null) return;
      raf = window.requestAnimationFrame(() => {
        raf = null;
        placeView();
      });
    };
    const ro = new ResizeObserver(() => {
      draw();
      placeView();
    });
    ro.observe(wrap);
    if (el) {
      ro.observe(el);
      el.addEventListener("scroll", onScroll, { passive: true });
    }
    const onVisible = () => {
      if (document.visibilityState === "visible" && dirtyRef.current) draw();
    };
    document.addEventListener("visibilitychange", onVisible);
    // Theme switches change the colours.
    const mo = new MutationObserver(() => draw());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
    return () => {
      if (raf != null) window.cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
      el?.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [pane, draw, placeView]);

  /** Centre the chart on a point of the minimap. */
  const goTo = useCallback(
    (clientX: number, clientY: number) => {
      const el = pane.current;
      const wrap = wrapRef.current;
      if (!el || !wrap) return;
      const r = wrap.getBoundingClientRect();
      const fx = Math.min(1, Math.max(0, (clientX - r.left) / Math.max(1, r.width)));
      const fy = Math.min(1, Math.max(0, (clientY - r.top) / Math.max(1, r.height)));
      const bodyH = bars.length * rowH;
      el.scrollLeft = Math.max(0, fx * el.scrollWidth - el.clientWidth / 2);
      el.scrollTop = Math.max(0, fy * bodyH - (el.clientHeight - headH) / 2);
    },
    [pane, bars.length, rowH, headH]
  );

  const dragging = useRef(false);

  return (
    <div
      ref={wrapRef}
      className="bg-background relative w-full shrink-0 cursor-crosshair touch-none overflow-hidden border-t select-none"
      style={{ height }}
      role="slider"
      tabIndex={0}
      aria-label="Programme overview: click or drag to move the chart; arrow keys pan"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={0}
      data-testid="gantt-minimap"
      data-minimap-rows={bars.length}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        dragging.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        goTo(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (dragging.current) goTo(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        dragging.current = false;
        e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onPointerCancel={() => {
        dragging.current = false;
      }}
      onKeyDown={(e) => {
        const el = pane.current;
        if (!el) return;
        const stepX = el.clientWidth * 0.5;
        const stepY = (el.clientHeight - headH) * 0.5;
        if (e.key === "ArrowLeft") el.scrollLeft -= stepX;
        else if (e.key === "ArrowRight") el.scrollLeft += stepX;
        else if (e.key === "ArrowUp") el.scrollTop -= stepY;
        else if (e.key === "ArrowDown") el.scrollTop += stepY;
        else if (e.key === "Home") el.scrollLeft = 0;
        else if (e.key === "End") el.scrollLeft = el.scrollWidth;
        else return;
        e.preventDefault();
      }}
    >
      <span ref={probeRef} aria-hidden className="hidden" />
      <canvas ref={canvasRef} aria-hidden className="block" />
      <div
        ref={viewRef}
        aria-hidden
        className={cn("pointer-events-none absolute top-0 left-0", styles.minimapViewport)}
        data-testid="gantt-minimap-viewport"
      />
    </div>
  );
});
