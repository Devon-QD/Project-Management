"use client";

import { memo, useMemo, type MouseEvent as ReactMouseEvent } from "react";

import { cn } from "@/lib/utils";
import styles from "@/modules/schedule/gantt.module.css";
import { linkLabel, type Point } from "@/modules/schedule/gantt-links";
import type { GanttDetail } from "@/modules/schedule/gantt-viewport";
import type { GanttLinkMode, GanttLinkStyle } from "@/modules/schedule/view-settings";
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
  /** Elapsed lag (1.36); null or missing = none. */
  elapsed?: { unit: "ed" | "eh"; hours: number } | null;
  /** Cross-project (master interface) link. */
  iface: boolean;
  /** Both ends on the critical path. */
  critical: boolean;
  /** Ends in two different work packages (1.25). */
  cross?: boolean;
  d: string;
  arrow: string;
  labelX: number;
  labelY: number;
  labelAnchor: "start" | "end";
  /** Row indexes of the two ends (for drawing only what is on screen). */
  fromRow: number;
  toRow: number;
  /** Square-cornered route, for hit testing bundled links (1.25). */
  points?: readonly Point[];
};

/**
 * Above this many resting links on screen, they are drawn as a handful of
 * combined paths (one per look) instead of one group each; hovering them
 * is then found from their geometry (gantt-deps.ts hitTestLinks). The lit
 * chain is always drawn link by link.
 */
export const LINK_BUNDLE_MIN = 240;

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
  /** Clean presentation links: thin, no labels, halos or motion (1.25). */
  linkStyle?: GanttLinkStyle;
  /** Adaptive detail (1.25): labels and halos only at full detail. */
  detail?: GanttDetail;
  bundleMin?: number;
};

function dashFor(l: Pick<GanttLinkShape, "iface" | "type">) {
  // Interface links dotted (round caps turn 0-length dashes into dots);
  // links leaving a start (SS / SF) dashed; FS / FF solid.
  if (l.iface) return "0 4.5";
  if (l.type === "SS" || l.type === "SF") return "5 4";
  return undefined;
}

type Bundle = { key: string; crit: boolean; iface: boolean; dash: string | undefined; d: string; arrows: string; count: number };

/** Resting links merged into one path per look (critical, interface, dash). */
function bundleLinks(links: readonly GanttLinkShape[], showCritical: boolean): Bundle[] {
  const groups = new Map<string, { crit: boolean; iface: boolean; dash: string | undefined; d: string[]; arrows: string[] }>();
  for (const l of links) {
    const crit = showCritical && l.critical;
    const dash = dashFor(l);
    const key = `${crit ? "c" : "n"}${l.iface ? "i" : "t"}${dash ?? "solid"}`;
    let g = groups.get(key);
    if (!g) {
      g = { crit, iface: l.iface, dash, d: [], arrows: [] };
      groups.set(key, g);
    }
    g.d.push(l.d);
    g.arrows.push(l.arrow);
  }
  return [...groups.entries()].map(([key, g]) => ({
    key,
    crit: g.crit,
    iface: g.iface,
    dash: g.dash,
    d: g.d.join(" "),
    arrows: g.arrows.join(" "),
    count: g.d.length,
  }));
}

/**
 * Dependency connectors over the chart (1.10.0). Softly rounded elbows with
 * tapered arrowheads; faint at rest, the hovered / selected chain lit with
 * a gentle flow (only when the Animations setting allows motion; CSS in
 * gantt.module.css). Memoised: hovering a bar re-renders the Gantt but not
 * this layer unless the chain changes.
 *
 * 1.25: only links near the viewport arrive here; a crowded screen bundles
 * its resting links, and the clean style / reduced detail drop labels,
 * halos and motion.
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
  linkStyle = "standard",
  detail = "full",
  bundleMin = LINK_BUNDLE_MIN,
}: Props) {
  const { rest, lit } = useMemo(() => {
    const r: GanttLinkShape[] = [];
    const l: GanttLinkShape[] = [];
    for (const s of links) (chain?.has(s.key) ? l : r).push(s);
    return { rest: r, lit: l };
  }, [links, chain]);
  const bundled = rest.length > bundleMin;
  const bundles = useMemo(
    () => (bundled ? bundleLinks(rest, showCritical) : null),
    [bundled, rest, showCritical]
  );
  if (!links.length) return null;
  const clean = linkStyle === "clean";
  const rich = !clean && detail === "full";
  const move = (key: string) => (e: ReactMouseEvent) => onHover(key, e.clientX, e.clientY);

  function draw(l: GanttLinkShape, on: boolean) {
    const crit = showCritical && l.critical;
    const label =
      on && !clean && detail !== "minimal" && (l.type !== "FS" || l.lag !== 0 || Boolean(l.lagHours) || Boolean(l.elapsed?.hours))
        ? linkLabel(l.type, l.lag, l.lagHours, l.elapsed)
        : null;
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
        data-cross={l.cross ? "true" : undefined}
        data-chain={on ? "true" : undefined}
      >
        {rich && (crit || on) ? <path className={styles.linkGlow} d={l.d} /> : null}
        <path className={styles.linkLine} d={l.d} strokeDasharray={dash} />
        <path className={styles.linkHead} d={l.arrow} />
        {on && rich ? <path className={styles.linkFlow} d={l.d} /> : null}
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
        styles.links,
        clean && styles.linksClean
      )}
      width={width}
      height={height}
      data-testid="gantt-links"
      data-gantt-link-mode={mode}
      data-gantt-link-style={linkStyle}
      data-gantt-link-count={links.length}
      data-gantt-chain-count={lit.length}
      data-gantt-link-bundled={bundles ? rest.length : undefined}
    >
      {bundles
        ? bundles.map((b) => (
            <g
              key={b.key}
              className={cn(styles.link, b.crit && styles.linkCrit, b.iface && styles.linkIface)}
              data-gantt-link-bundle={b.key}
              data-gantt-link-bundle-count={b.count}
            >
              {rich && b.crit ? <path className={styles.linkGlow} d={b.d} /> : null}
              <path className={styles.linkLine} d={b.d} strokeDasharray={b.dash} />
              <path className={styles.linkHead} d={b.arrows} />
            </g>
          ))
        : null}
      {/* Resting links first so the lit chain sits on top of them. One keyed
          list, so a link moving into the chain keeps its element (and the
          hover under the mouse). */}
      {(bundles ? lit : [...rest, ...lit]).map((l) => draw(l, Boolean(chain?.has(l.key))))}
    </svg>
  );
});
