"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

import {
  hexToHsv,
  hsvToHex,
  normalizeHex,
  type Hsv,
} from "@/lib/color/hsv";
import { cn } from "@/lib/utils";

const SIZE = 220;
const RING = 26;
const INNER = SIZE - RING * 2;
const HALF = SIZE / 2;

type Props = {
  value: string;
  onChange: (hex: string) => void;
  className?: string;
};

function hueAtPoint(clientX: number, clientY: number, rect: DOMRect): number {
  const cx = rect.left + HALF;
  const cy = rect.top + HALF;
  const angle = Math.atan2(clientY - cy, clientX - cx) * (180 / Math.PI);
  return (angle + 360) % 360;
}

function inHueRing(clientX: number, clientY: number, rect: DOMRect): boolean {
  const cx = rect.left + HALF;
  const cy = rect.top + HALF;
  const dx = clientX - cx;
  const dy = clientY - cy;
  const r = Math.hypot(dx, dy);
  const innerR = HALF - RING;
  return r >= innerR - 4 && r <= HALF + 2;
}

function svAtPoint(
  clientX: number,
  clientY: number,
  rect: DOMRect
): { s: number; v: number } {
  const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  const y = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
  return { s: x, v: 1 - y };
}

export function HsvColorPicker({ value, onChange, className }: Props) {
  const labelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const svRef = useRef<HTMLDivElement>(null);
  const normalized = normalizeHex(value) ?? "#0f766e";
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(normalized) ?? { h: 174, s: 0.79, v: 0.46 });
  const [hexInput, setHexInput] = useState(normalized);
  const dragRef = useRef<"hue" | "sv" | null>(null);

  useEffect(() => {
    const next = normalizeHex(value);
    if (!next) return;
    const parsed = hexToHsv(next);
    if (!parsed) return;
    setHsv(parsed);
    setHexInput(next);
  }, [value]);

  const emit = useCallback(
    (next: Hsv) => {
      setHsv(next);
      const hex = hsvToHex(next.h, next.s, next.v);
      setHexInput(hex);
      onChange(hex);
    },
    [onChange]
  );

  const onHuePointer = useCallback(
    (clientX: number, clientY: number) => {
      const el = rootRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (!inHueRing(clientX, clientY, rect)) return;
      emit({ ...hsv, h: hueAtPoint(clientX, clientY, rect) });
    },
    [emit, hsv]
  );

  const onSvPointer = useCallback(
    (clientX: number, clientY: number) => {
      const el = svRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const { s, v } = svAtPoint(clientX, clientY, rect);
      emit({ ...hsv, s, v });
    },
    [emit, hsv]
  );

  const onPointerDown = (e: ReactPointerEvent) => {
    const el = rootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const inRing = inHueRing(e.clientX, e.clientY, rect);
    const svBox = svRef.current?.getBoundingClientRect();
    const inSv =
      svBox &&
      e.clientX >= svBox.left &&
      e.clientX <= svBox.right &&
      e.clientY >= svBox.top &&
      e.clientY <= svBox.bottom;
    if (inRing) {
      dragRef.current = "hue";
      el.setPointerCapture(e.pointerId);
      onHuePointer(e.clientX, e.clientY);
    } else if (inSv) {
      dragRef.current = "sv";
      svRef.current?.setPointerCapture(e.pointerId);
      onSvPointer(e.clientX, e.clientY);
    }
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    if (dragRef.current === "hue") onHuePointer(e.clientX, e.clientY);
    if (dragRef.current === "sv") onSvPointer(e.clientX, e.clientY);
  };

  const onPointerUp = (e: ReactPointerEvent) => {
    dragRef.current = null;
    rootRef.current?.releasePointerCapture(e.pointerId);
    svRef.current?.releasePointerCapture(e.pointerId);
  };

  const hueThumbAngle = (hsv.h - 90) * (Math.PI / 180);
  const hueThumbR = HALF - RING / 2;
  const hueX = HALF + hueThumbR * Math.cos(hueThumbAngle);
  const hueY = HALF + hueThumbR * Math.sin(hueThumbAngle);

  const svLeft = `${hsv.s * 100}%`;
  const svTop = `${(1 - hsv.v) * 100}%`;
  const pureHue = hsvToHex(hsv.h, 1, 1);

  return (
    <div
      className={cn("flex flex-wrap items-start gap-4", className)}
      data-testid="hsv-color-picker"
    >
      <div
        ref={rootRef}
        role="group"
        aria-labelledby={labelId}
        className="relative touch-none select-none"
        style={{ width: SIZE, height: SIZE }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div
          className="absolute inset-0 rounded-full"
          style={{
            background:
              "conic-gradient(from 0deg, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)",
          }}
        />
        <div
          className="bg-background absolute rounded-full"
          style={{
            inset: RING,
            width: INNER,
            height: INNER,
            left: RING,
            top: RING,
          }}
        />
        <div
          ref={svRef}
          className="absolute overflow-hidden rounded-full"
          style={{
            width: INNER,
            height: INNER,
            left: RING,
            top: RING,
            backgroundColor: pureHue,
            backgroundImage:
              "linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent)",
          }}
        >
          <span
            className="border-background pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow-sm"
            style={{
              left: svLeft,
              top: svTop,
              backgroundColor: normalized,
            }}
          />
        </div>
        <span
          className="border-background pointer-events-none absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow-md"
          style={{
            left: hueX,
            top: hueY,
            backgroundColor: pureHue,
          }}
        />
      </div>

      <div className="flex min-w-[10rem] flex-col gap-2">
        <span id={labelId} className="text-muted-foreground text-xs font-medium">
          Hex colour
        </span>
        <div className="flex items-center gap-2">
          <span
            className="border-border size-10 shrink-0 border"
            style={{ backgroundColor: normalized }}
            aria-hidden
          />
          <input
            type="text"
            className="border-input bg-background h-9 w-28 rounded-none border px-2 font-mono text-sm uppercase"
            value={hexInput}
            spellCheck={false}
            aria-label="Sidebar colour hex"
            data-testid="org-color-hex"
            onChange={(e) => {
              const raw = e.target.value.startsWith("#")
                ? e.target.value
                : `#${e.target.value}`;
              setHexInput(raw);
              const ok = normalizeHex(raw);
              if (ok) {
                const parsed = hexToHsv(ok);
                if (parsed) {
                  setHsv(parsed);
                  onChange(ok);
                }
              }
            }}
            onBlur={() => {
              const ok = normalizeHex(hexInput);
              if (ok) setHexInput(ok);
              else setHexInput(normalized);
            }}
          />
        </div>
        <p className="text-muted-foreground text-xs">
          Drag the outer ring for hue; the inner disc for saturation and brightness.
        </p>
      </div>
    </div>
  );
}