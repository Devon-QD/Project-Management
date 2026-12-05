import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { HEALTH } from "@/lib/design-tokens";
import { contrastRatio } from "@/lib/roles/colors";
import {
  MAX_PILL_TINT,
  SOFT_DARK,
  SOFT_LIGHT,
  mixSrgb,
  type SoftPalette,
} from "@/lib/theme/soft-palette";

const css = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  ""
);

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} block`).toBeGreaterThanOrEqual(0);
  const body = css.slice(start, css.indexOf("\n}", start));
  const vars: Record<string, string> = {};
  for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    vars[m[1]!] = m[2]!.replace(/\s+/g, " ").trim();
  }
  return vars;
}

const ROOT = block(":root");
const DARK = { ...ROOT, ...block(".dark") };
const DARK_OWN = block(".dark");

/** Resolves var() and `color-mix(in srgb, …)` to #rrggbb. */
function resolve(vars: Record<string, string>, value: string): string {
  const v = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  if (ref) {
    const next = vars[ref[1]!];
    expect(next, `${ref[1]} is defined`).toBeDefined();
    return resolve(vars, next!);
  }
  const mix = /^color-mix\(in srgb, (.+) (\d+)%, (.+)\)$/.exec(v);
  if (mix) return mixSrgb(resolve(vars, mix[1]!), resolve(vars, mix[3]!), Number(mix[2]) / 100);
  throw new Error(`Cannot resolve ${v}`);
}

const MODES: [string, Record<string, string>, SoftPalette][] = [
  ["Soft Light", ROOT, SOFT_LIGHT],
  ["Soft Dark", DARK, SOFT_DARK],
];

const TOKEN_OF: Record<keyof SoftPalette, string> = {
  canvas: "--bg-canvas",
  surface: "--bg-surface",
  elevated: "--bg-elevated",
  input: "--bg-input",
  textPrimary: "--text-primary",
  textSecondary: "--text-secondary",
  statusOnTrack: "--status-on-track",
  statusAtRisk: "--status-at-risk",
  statusBlocked: "--status-blocked",
  statusPresence: "--status-presence",
};

describe("soft theme tokens (globals.css)", () => {
  it.each(MODES)("%s semantic tokens match the owner's palette", (_, vars, palette) => {
    for (const [key, token] of Object.entries(TOKEN_OF)) {
      expect(vars[token], token).toBe(palette[key as keyof SoftPalette]);
    }
  });

  it("sets dividers, accent tint and elevated shadow from the brief", () => {
    expect(ROOT["--border-subtle"]).toBe("rgba(15, 23, 42, 0.08)");
    expect(DARK_OWN["--border-subtle"]).toBe("rgba(255, 255, 255, 0.07)");
    expect(ROOT["--accent-tint"]).toBe("rgba(217, 119, 6, 0.09)");
    expect(DARK_OWN["--accent-tint"]).toBe("rgba(245, 158, 11, 0.12)");
    expect(ROOT["--shadow-elevated"]).toBe("0 4px 20px rgba(15, 23, 42, 0.05)");
    expect(DARK_OWN["--shadow-elevated"]).toBeDefined();
  });

  it.each([
    ["Soft Light", ROOT],
    ["Soft Dark", DARK_OWN],
  ])("%s points the existing tokens at the semantic ones", (_, vars) => {
    expect(vars["--background"]).toBe("var(--bg-canvas)");
    expect(vars["--canvas"]).toBe("var(--bg-canvas)");
    expect(vars["--card"]).toBe("var(--bg-elevated)");
    expect(vars["--popover"]).toBe("var(--bg-elevated)");
    expect(vars["--muted"]).toBe("var(--bg-surface)");
    expect(vars["--foreground"]).toBe("var(--text-primary)");
    expect(vars["--card-foreground"]).toBe("var(--text-primary)");
    expect(vars["--popover-foreground"]).toBe("var(--text-primary)");
    expect(vars["--muted-foreground"]).toBe("var(--text-secondary)");
    expect(vars["--border"]).toBe("var(--border-subtle)");
    expect(vars["--input"]).toContain("var(--text-primary)");
    expect(vars["--elevation-float"]).toContain("var(--shadow-elevated)");
  });

  it("maps health onto the status tokens", () => {
    expect(ROOT["--health-on-track"]).toContain("var(--status-on-track)");
    expect(ROOT["--health-at-risk"]).toContain("var(--status-at-risk)");
    expect(ROOT["--health-delayed"]).toContain("var(--status-blocked)");
    expect(DARK_OWN["--health-on-track"]).toBe("var(--status-on-track)");
    expect(DARK_OWN["--health-at-risk"]).toBe("var(--status-at-risk)");
    expect(DARK_OWN["--health-delayed"]).toBe("var(--status-blocked)");
  });

  it.each(MODES)("%s body text is AA on canvas, panels and cards", (_, vars, p) => {
    for (const bg of [p.canvas, p.surface, p.elevated, p.input]) {
      expect(contrastRatio(p.textPrimary, bg)).toBeGreaterThanOrEqual(7);
      expect(contrastRatio(p.textSecondary, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(resolve(vars, "var(--muted-foreground)"), bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(MODES)("%s health text stays AA on every surface and pill tint", (_, vars, p) => {
    for (const token of ["--health-on-track", "--health-at-risk", "--health-delayed"]) {
      const ink = resolve(vars, `var(${token})`);
      for (const bg of [p.canvas, p.surface, p.elevated]) {
        for (let tint = 0; tint <= MAX_PILL_TINT + 1e-9; tint += 0.05) {
          const pill = mixSrgb(ink, bg, tint);
          expect(
            contrastRatio(ink, pill),
            `${token} ${ink} on ${Math.round(tint * 100)}% tint over ${bg}`
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("keeps the HEALTH design tokens equal to the light health colours", () => {
    expect(HEALTH.on_track.color.toLowerCase()).toBe(resolve(ROOT, "var(--health-on-track)"));
    expect(HEALTH.at_risk.color.toLowerCase()).toBe(resolve(ROOT, "var(--health-at-risk)"));
    expect(HEALTH.delayed.color.toLowerCase()).toBe(resolve(ROOT, "var(--health-delayed)"));
  });

  it("keeps the Gantt glow on tokens, both canvases", () => {
    expect(ROOT["--gantt-glow"]).toBe("var(--brand)");
    expect(DARK_OWN["--gantt-glow"]).toContain("var(--brand)");
    expect(ROOT["--gantt-glow-risk"]).toBe("var(--status-at-risk)");
    expect(DARK_OWN["--gantt-glow-risk"]).toBe("var(--status-at-risk)");
  });
});

describe("Gantt breathing and drawer motion", () => {
  const gantt = readFileSync(
    path.resolve(__dirname, "../../modules/schedule/gantt.module.css"),
    "utf8"
  );

  it("keeps the Gantt keyframes and timing, gated by the Animations setting", () => {
    for (const name of ["gantt-bar-pulse", "gantt-fill-sheen", "gantt-today-ping"]) {
      expect(gantt).toContain(`@keyframes ${name}`);
    }
    expect(gantt).toMatch(
      /html:not\(\[data-motion="reduce"\]\)\)\s*\.barPulse\s*\{\s*animation: gantt-bar-pulse 2\.4s ease-in-out infinite;/
    );
    expect(gantt).toMatch(/\.fillPulse\s*\{\s*animation: gantt-fill-sheen 2\.4s ease-in-out infinite;/);
    expect(gantt).toMatch(/\.todayPing\s*\{\s*animation: gantt-today-ping 2s ease-out infinite;/);
  });

  it("slides the task drawer only when motion is allowed", () => {
    expect(css).toMatch(
      /html:not\(\[data-motion="reduce"\]\) \.pm-drawer\[data-state="open"\]:not\(\[data-enter="instant"\]\) \{\s*animation: pm-drawer-in 220ms cubic-bezier\(0\.22, 1, 0\.36, 1\);/
    );
    expect(css).toMatch(
      /html:not\(\[data-motion="reduce"\]\) \.pm-drawer\[data-state="closing"\] \{\s*animation: pm-drawer-out 220ms cubic-bezier\(0\.22, 1, 0\.36, 1\) forwards;/
    );
  });
});
