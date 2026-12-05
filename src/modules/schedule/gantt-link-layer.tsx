"use client";

import { memo, type MouseEvent as ReactMouseEvent } from "react";

import { cn } from "@/lib/utils";
import styles from "@/modules/schedule/gantt.module.css";
import { linkLabel } from "@/modules/schedule/gantt-links";
import type { GanttLinkMode } from "@/modules/schedule/view-settings";
import type { DependencyType } from "@/modules/tasks/store";

/** A link the Gantt can draw: who it joins, how, and its memoised geometry. */
export type GanttLinkShape = {
  key: string;
  pred: string;
  succ: string;
  type: DependencyType;
  lag: number;
  /** Exact hours when the lag was given in hours (1.25). */
  lagHours?: number | null;
  /** Cross-project (master interface) link. */
  iface: boolean;
  /** Both ends on the critical path. */
  critical: boolean;
  d: string;
  arrow: string;
  labelX: number;
  labelY: number;
  labelAnchor: "start" | "end";
  /** Row indexes of the two ends (for drawing only what is on screen). */
  fromRow: number;
  toRow: number;
};

type Props = {
  links: readonly GanttLinkShape[];
  /** Link keys on the lit chain; null when nothing is hovered or selected. */
  chain: ReadonlySet<string> | null;
  mode: GanttLinkMode;
  showCritical: boolean;
  width: number;
  height: number;
  onHover: (key: string, x: number, y: number) => void;
  onLeave: () => void;
};

function dashFor(l: GanttLinkShape) {
  // Interface links dotted (round caps turn 0-length dashes into dots);
  // links leaving a start (SS / SF) dashed; FS / FF solid.
  if (l.iface) return "0 4.5";
  if (l.type === "SS" || l.type === "SF") return "5 4";
  return undefined;
}

/**
 * Dependency connectors over the chart (1.10.0). Softly rounded elbows with
 * tapered arrowheads; faint at rest, the hovered / selected chain lit with
 * a gentle flow (only when the Animations setting allows motion; CSS in
 * gantt.module.css). Memoised: hovering a bar re-renders the Gantt but not
 * this layer unless the chain changes.
 */
export const GanttLinkLayer = memo(function GanttLinkLayer({
  links,
  chain,
  mode,
  showCritical,
  width,
  height,
  onHover,
  onLeave,
}: Props) {
  if (!links.length) return null;
  const rest: GanttLinkShape[] = [];
  const lit: GanttLinkShape[] = [];
  for (const l of links) (chain?.has(l.key) ? lit : rest).push(l);
  const move = (key: string) => (e: ReactMouseEvent) => onHover(key, e.clientX, e.clientY);

  function draw(l: GanttLinkShape, on: boolean) {
    const crit = showCritical && l.critical;
    const label =
      on && (l.type !== "FS" || l.lag !== 0 || Boolean(l.lagHours)) ? linkLabel(l.type, l.lag, l.lagHours) : null;
    const dash = dashFor(l);
    return (
      <g
        key={l.key}
        className={cn(
          styles.link,
          on && styles.linkLit,
          crit && styles.linkCrit,
          l.iface && styles.linkIface
        )}
        data-testid={`gantt-link-${l.pred}-${l.succ}`}
        data-gantt-link={l.key}
        data-link-type={l.type}
        data-link-lag={l.lag || undefined}
        data-interface={l.iface ? "true" : undefined}
        data-critical={crit ? "true" : undefined}
        data-chain={on ? "true" : undefined}
      >
        {crit || on ? <path className={styles.linkGlow} d={l.d} /> : null}
        <path className={styles.linkLine} d={l.d} strokeDasharray={dash} />
        <path className={styles.linkHead} d={l.arrow} />
        {on ? <path className={styles.linkFlow} d={l.d} /> : null}
        {label ? (
          <text
            className={styles.linkLabel}
            x={l.labelX}
            y={l.labelY}
            textAnchor={l.labelAnchor}
          >
            {label}
          </text>
        ) : null}
        <path
          className={styles.linkHit}
          d={l.d}
          data-gantt-link-hit={l.key}
          onMouseMove={move(l.key)}
          onMouseLeave={onLeave}
        />
      </g>
    );
  }

  return (
    <svg
      aria-hidden
      className={cn(
        "pointer-events-none absolute top-0 left-0 z-[6] overflow-visible",
        styles.links
      )}
      width={width}
      height={height}
      data-testid="gantt-links"
      data-gantt-link-mode={mode}
      data-gantt-link-count={links.length}
      data-gantt-chain-count={lit.length}
    >
      {/* Resting links first so the lit chain sits on top of them. One keyed
          list, so a link moving into the chain keeps its element (and the
          hover under the mouse). */}
      {[...rest, ...lit].map((l) => draw(l, Boolean(chain?.has(l.key))))}
    </svg>
  );
});
