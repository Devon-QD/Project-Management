/**
 * Graphic indicator icons as small inline SVGs. Colours are the 1.9.0
 * status tokens (TONE_VAR), so they follow all seven themes and dark mode;
 * print and PDF pass `hex` for fixed colours.
 */
import type { CSSProperties } from "react";

import {
  ICON_LABEL,
  ICON_TONE,
  TONE_HEX,
  TONE_VAR,
  type IndicatorIcon as Icon,
} from "@/lib/formula/indicators";
import { ERROR_TEXT, type FieldCellView } from "@/modules/custom-fields/display";

export function IndicatorIcon({
  icon,
  size = 12,
  hex = false,
  title,
  className,
}: {
  icon: Icon;
  size?: number;
  /** Fixed light-theme colours (print, PDF previews) instead of theme tokens. */
  hex?: boolean;
  title?: string;
  className?: string;
}) {
  const tone = ICON_TONE[icon];
  const color = hex ? TONE_HEX[tone] : TONE_VAR[tone];
  const label = title ?? ICON_LABEL[icon];
  const style: CSSProperties = { color, flexShrink: 0 };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      role="img"
      aria-label={label}
      data-indicator={icon}
      className={className}
      style={style}
    >
      <title>{label}</title>
      {iconPath(icon)}
    </svg>
  );
}

function iconPath(icon: Icon) {
  switch (icon) {
    case "circle-green":
    case "circle-amber":
    case "circle-red":
    case "circle-blue":
      return <circle cx="8" cy="8" r="6.5" fill="currentColor" />;
    case "circle-grey":
      return <circle cx="8" cy="8" r="5.75" fill="none" stroke="currentColor" strokeWidth="2" />;
    case "flag-green":
    case "flag-amber":
    case "flag-red":
    case "flag-blue":
      return (
        <>
          <rect x="3" y="1.5" width="1.6" height="13" rx="0.8" fill="currentColor" />
          <path d="M4.6 2.2h8.2l-2.2 3.3 2.2 3.3H4.6z" fill="currentColor" />
        </>
      );
    case "arrow-up":
      return <path d="M8 1.5l5.5 6h-3.5v7h-4v-7H2.5z" fill="currentColor" />;
    case "arrow-down":
      return <path d="M8 14.5l5.5-6h-3.5v-7h-4v7H2.5z" fill="currentColor" />;
    case "arrow-right":
      return <path d="M14.5 8l-6 5.5v-3.5h-7v-4h7V2.5z" fill="currentColor" />;
    case "check":
      return <path d="M2 8.5l4 4 8-9" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />;
    case "cross":
      return <path d="M3 3l10 10M13 3L3 13" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />;
    case "star-full":
      return <path d={STAR} fill="currentColor" />;
    case "star-half":
      return (
        <>
          <defs>
            <clipPath id="ind-star-half">
              <rect x="0" y="0" width="8" height="16" />
            </clipPath>
          </defs>
          <path d={STAR} fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path d={STAR} fill="currentColor" clipPath="url(#ind-star-half)" />
        </>
      );
    case "star-empty":
      return <path d={STAR} fill="none" stroke="currentColor" strokeWidth="1.3" />;
  }
}

const STAR = "M8 1.2l2.1 4.4 4.8.6-3.5 3.3.9 4.8L8 12l-4.3 2.3.9-4.8L1.1 6.2l4.8-.6z";

/** A table cell's contents: icon and/or text, or #ERROR with the reason on hover. */
export function FieldCell({
  view,
  hex = false,
  testId,
}: {
  view: FieldCellView;
  hex?: boolean;
  testId?: string;
}) {
  if (view.error) {
    return (
      <span
        className="cursor-help font-mono text-[11px] text-[var(--status-delayed)]"
        style={hex ? { color: TONE_HEX.red } : undefined}
        title={view.error}
        data-testid={testId}
        data-error={view.error}
      >
        {ERROR_TEXT}
      </span>
    );
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-1" data-testid={testId} title={view.text || undefined}>
      {view.icon ? <IndicatorIcon icon={view.icon} hex={hex} title={view.text ? `${ICON_LABEL[view.icon]}: ${view.text}` : undefined} /> : null}
      {view.showText ? <span className="truncate">{view.text}</span> : null}
    </span>
  );
}
