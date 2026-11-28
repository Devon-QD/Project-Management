"use client";

import { useLayoutEffect, useRef } from "react";

import { cn } from "@/lib/utils";

const MIN_SCALE = 0.42;

type FitTextProps = {
  children: React.ReactNode;
  className?: string;
  /** Shown on hover; defaults to the rendered text. */
  title?: string;
};

/**
 * Scale a single-line figure to the container width. If it would shrink
 * below MIN_SCALE, wrap instead. Truncation is a last resort.
 */
export function FitText({ children, className, title }: FitTextProps) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;

    const fit = () => {
      inner.style.transform = "none";
      inner.classList.remove(
        "whitespace-normal",
        "break-words",
        "line-clamp-2"
      );
      inner.classList.add("whitespace-nowrap");
      const avail = outer.clientWidth;
      if (avail <= 0) return;
      const needed = inner.scrollWidth;
      if (needed <= avail) {
        inner.dataset.fit = "fit";
        return;
      }
      const scale = avail / needed;
      if (scale >= MIN_SCALE) {
        inner.style.transform = `scale(${scale})`;
        inner.dataset.fit = "scaled";
        return;
      }
      inner.style.transform = "none";
      inner.classList.remove("whitespace-nowrap");
      inner.classList.add("whitespace-normal", "break-words");
      inner.dataset.fit = "wrap";
      if (
        inner.scrollHeight > outer.clientHeight + 1 &&
        outer.clientHeight > 0
      ) {
        inner.classList.add("line-clamp-2");
        inner.dataset.fit = "truncate";
      }
    };

    fit();
    if (!title) {
      const text = inner.innerText.replace(/\s+/g, " ").trim();
      if (text) outer.title = text;
    }
    const ro = new ResizeObserver(fit);
    ro.observe(outer);
    return () => ro.disconnect();
  }, [children, title]);

  return (
    <div
      ref={outerRef}
      data-slot="kpi-fit-text"
      title={title}
      className={cn("max-w-full min-w-0 overflow-hidden", className)}
    >
      <div
        ref={innerRef}
        className="origin-left whitespace-nowrap"
        data-fit="fit"
      >
        {children}
      </div>
    </div>
  );
}
