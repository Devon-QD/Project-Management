"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type RefObject,
} from "react";

/**
 * Long lists draw only the rows near the screen (1.47.0): the task list and
 * board drew all 5,000 rows of Orion. Rows may differ in height; each drawn
 * row is measured, and rows not drawn yet count as the average so far.
 *
 * The page (or any element around the list) may scroll: the list's place on
 * screen is read on every scroll. Lists up to `threshold` rows draw everything,
 * so the browser's Find (Ctrl+F) still sees every row of an ordinary project.
 */
export const VIRTUAL_ROWS_FROM = 200;

/** The visible span is tracked in steps, so scrolling redraws every 240px, not every pixel. */
const STEP = 240;

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const noopRef = () => {};

export type VirtualRows<E extends HTMLElement> = {
  /** False for short lists: every row is drawn and the pads are 0. */
  enabled: boolean;
  /** First row to draw. */
  start: number;
  /** One past the last row to draw. */
  end: number;
  /** Space for the rows above `start` and below `end`, in px. */
  padTop: number;
  padBottom: number;
  /** Put on the element that holds the rows (tbody, ul). */
  listRef: RefObject<E | null>;
  /** Ref for the row with this key, so its height is measured. */
  measure: (key: string) => (el: HTMLElement | null) => void;
};

/** First row whose bottom is below `y` (offsets has one more entry than rows). */
export function firstRowEndingAfter(offsets: ArrayLike<number>, y: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid + 1]! <= y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** First row (from `from`) whose top is at or below `y`. */
export function firstRowStartingAt(offsets: ArrayLike<number>, y: number, from = 0): number {
  let lo = from;
  let hi = offsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid]! < y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function useVirtualRows<E extends HTMLElement>({
  keys,
  estimate,
  overscan = 900,
  threshold = VIRTUAL_ROWS_FROM,
}: {
  /** Row keys in drawing order; keep the array stable while it is unchanged. */
  keys: readonly string[];
  /** Height of a row before it is measured, in px. */
  estimate: number;
  /** How much to draw above and below the screen, in px. */
  overscan?: number;
  threshold?: number;
}): VirtualRows<E> {
  const enabled = keys.length > threshold;
  const listRef = useRef<E | null>(null);
  const heights = useRef(new Map<string, number>());
  const [measured, bump] = useReducer((n: number) => n + 1, 0);
  // The visible span of the list, in px from its top. The first draw (and
  // the server's) assumes the top of the list is on screen.
  const [win, setWin] = useState({ top: 0, bottom: 1200 });

  const bumpFrame = useRef(0);
  const observer = useRef<ResizeObserver | null>(null);
  const refs = useRef(new Map<string, (el: HTMLElement | null) => void>());

  const getObserver = useCallback(() => {
    if (observer.current || typeof ResizeObserver === "undefined") return observer.current;
    observer.current = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const key = el.dataset.vkey;
        if (!key || !el.isConnected) continue;
        const h = entry.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight;
        if (!h) continue;
        const prev = heights.current.get(key);
        if (prev === undefined || Math.abs(prev - h) > 0.5) {
          heights.current.set(key, h);
          changed = true;
        }
      }
      if (changed && !bumpFrame.current) {
        bumpFrame.current = requestAnimationFrame(() => {
          bumpFrame.current = 0;
          bump();
        });
      }
    });
    return observer.current;
  }, []);

  useEffect(
    () => () => {
      observer.current?.disconnect();
      observer.current = null;
      if (bumpFrame.current) cancelAnimationFrame(bumpFrame.current);
    },
    []
  );

  const measure = useCallback(
    (key: string) => {
      let fn = refs.current.get(key);
      if (!fn) {
        let current: HTMLElement | null = null;
        fn = (el: HTMLElement | null) => {
          const ro = getObserver();
          if (current && current !== el) ro?.unobserve(current);
          current = el;
          if (el) {
            el.dataset.vkey = key;
            ro?.observe(el);
          }
        };
        refs.current.set(key, fn);
      }
      return fn;
    },
    [getObserver]
  );

  const offsets = useMemo(() => {
    if (!enabled) return null;
    const h = heights.current;
    let sum = 0;
    let n = 0;
    for (const v of h.values()) {
      sum += v;
      n += 1;
    }
    const est = n ? sum / n : estimate;
    const o = new Float64Array(keys.length + 1);
    for (let i = 0; i < keys.length; i++) o[i + 1] = o[i]! + (h.get(keys[i]!) ?? est);
    return o;
    // `measured` changes when a drawn row's height changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, measured, enabled, estimate]);

  useIsoLayoutEffect(() => {
    if (!enabled) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const el = listRef.current;
      if (!el) return;
      const top = -el.getBoundingClientRect().top;
      const next = {
        top: Math.floor(top / STEP) * STEP,
        bottom: Math.ceil((top + window.innerHeight) / STEP) * STEP,
      };
      setWin((w) => (w.top === next.top && w.bottom === next.bottom ? w : next));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      document.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", onScroll);
    };
  }, [enabled, keys]);

  if (!enabled || !offsets) {
    return { enabled: false, start: 0, end: keys.length, padTop: 0, padBottom: 0, listRef, measure: () => noopRef };
  }
  const start = firstRowEndingAfter(offsets, win.top - overscan);
  const end = firstRowStartingAt(offsets, win.bottom + overscan, start);
  return {
    enabled: true,
    start,
    end,
    padTop: offsets[start]!,
    padBottom: offsets[keys.length]! - offsets[end]!,
    listRef,
    measure,
  };
}
