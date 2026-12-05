"use client";

import { useState } from "react";

import type { DifferenceItem } from "@/modules/schedule/import/differences";

/**
 * Import preview: what will look different from the source file, in plain
 * language. "Visible" rows are open by default; data EdgeProjects does not use is
 * collapsed so it never buries the rows that matter.
 */
export function DifferencesPanel({ items }: { items: DifferenceItem[] }) {
  const [showIgnored, setShowIgnored] = useState(false);
  const visible = items.filter((i) => i.impact === "visible");
  const kept = items.filter((i) => i.impact === "kept");
  const ignored = items.filter((i) => i.impact === "ignored");
  const ignoredCount = ignored.reduce((n, i) => n + i.fields.length, 0);

  return (
    <section className="space-y-2 rounded-none border p-3 text-sm" data-import-differences>
      <h3 className="font-medium">What will look different from the file</h3>
      {visible.length === 0 ? (
        <p className="text-muted-foreground text-xs" data-import-differences-none>
          Dates, links, outline and progress import as they are in the file.
        </p>
      ) : (
        <ul className="space-y-2" data-import-differences-visible>
          {visible.map((d) => (
            <li key={d.title} className="border-l-2 border-amber-500 pl-2">
              <p className="font-medium">
                {d.title} <span className="text-muted-foreground font-normal">· {d.count}</span>
              </p>
              <p className="text-muted-foreground text-xs">{d.detail}</p>
              {d.sample ? (
                <p className="text-muted-foreground font-mono text-xs">e.g. {d.sample}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {kept.length ? (
        <ul className="text-muted-foreground space-y-1 text-xs" data-import-differences-kept>
          {kept.map((d) => (
            <li key={d.title}>
              <span className="text-foreground">{d.title}</span> — {d.detail}
            </li>
          ))}
        </ul>
      ) : null}
      {ignored.length ? (
        <div className="text-muted-foreground text-xs">
          <button
            type="button"
            className="underline"
            onClick={() => setShowIgnored((v) => !v)}
            aria-expanded={showIgnored}
          >
            {showIgnored ? "Hide" : "Show"} {ignoredCount} source field(s) EdgeProjects does not use
          </button>
          {showIgnored ? (
            <p className="mt-1 font-mono break-words" data-import-differences-ignored>
              {ignored.flatMap((d) => d.fields).join(", ")}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
