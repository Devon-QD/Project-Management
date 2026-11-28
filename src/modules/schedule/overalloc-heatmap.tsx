import { ProgressFill } from "@/components/progress-fill";
import type { OverallocResult } from "@/lib/schedule/overallocation";

const SHOW = 40;

function peakRows(result: OverallocResult) {
  const byRes = new Map<
    string,
    { name: string; peak: number; maxUnits: number; overDays: number }
  >();
  for (const c of result.cells) {
    const load = c.maxUnits > 0 ? c.units / c.maxUnits : c.units;
    const prev = byRes.get(c.resourceId);
    if (!prev) {
      byRes.set(c.resourceId, {
        name: c.resourceName,
        peak: load,
        maxUnits: c.maxUnits,
        overDays: c.units > c.maxUnits + 1e-9 ? 1 : 0,
      });
    } else {
      prev.peak = Math.max(prev.peak, load);
      if (c.units > c.maxUnits + 1e-9) prev.overDays += 1;
    }
  }
  return [...byRes.values()].sort(
    (a, b) => b.peak - a.peak || a.name.localeCompare(b.name)
  );
}

export function OverallocHeatmap({
  result,
  org = false,
}: {
  result: OverallocResult;
  org?: boolean;
}) {
  const peaks = peakRows(result);
  const hasResources = result.cells.length > 0 || result.over.length > 0;
  return (
    <section
      className="space-y-2 border p-3"
      data-overalloc-heatmap
      data-overalloc-org={org ? "1" : undefined}
      aria-label={org ? "Org resource overallocation" : "Resource overallocation"}
    >
      <h3 className="text-sm font-semibold">
        {org ? "Org resource overallocation" : "Resource overallocation"}
      </h3>
      <p className="text-muted-foreground text-xs">
        Assignment units vs max units per day
        {org ? " · same person across member projects" : ""}. Not levelling —
        display only.
      </p>
      {!hasResources ? (
        <p className="text-muted-foreground text-xs" data-overalloc-empty>
          {org
            ? "No named org resources on member projects."
            : "No resource overallocation vs max units."}
        </p>
      ) : (
        <>
          <ul className="space-y-2" data-overalloc-peaks>
            {peaks.map((p) => {
              const pct = Math.round(Math.min(999, p.peak * 100));
              const over = p.peak > 1 + 1e-9;
              return (
                <li
                  key={p.name}
                  className="grid grid-cols-[minmax(0,1fr)_minmax(8rem,12rem)_auto] items-center gap-2"
                >
                  <span className="truncate text-xs font-medium">{p.name}</span>
                  <ProgressFill
                    value={Math.min(100, pct)}
                    tone={over ? "danger" : "success"}
                    layout="inline"
                    label={`${p.name} load`}
                  />
                  <span className="text-muted-foreground text-[10px] tabular-nums">
                    peak {p.peak.toFixed(2)}× · {p.overDays}d over
                  </span>
                </li>
              );
            })}
          </ul>
          {result.over.length === 0 ? (
            <p className="text-muted-foreground text-xs">
              No resource overallocation vs max units.
            </p>
          ) : (
            <div className="max-h-36 overflow-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b">
                    <th className="p-1">Resource</th>
                    <th className="p-1">Date</th>
                    <th className="p-1">Units</th>
                    <th className="p-1">Max</th>
                  </tr>
                </thead>
                <tbody>
                  {result.over.slice(0, SHOW).map((c) => (
                    <tr
                      key={`${c.resourceId}-${c.date}`}
                      className="bg-health-at-risk/15 border-b"
                    >
                      <td className="p-1">{c.resourceName}</td>
                      <td className="p-1 tabular-nums">{c.date.slice(0, 10)}</td>
                      <td className="p-1 tabular-nums">{c.units}</td>
                      <td className="p-1 tabular-nums">{c.maxUnits}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {result.over.length > SHOW ? (
                <p className="text-muted-foreground pt-1 text-[10px]">
                  +{result.over.length - SHOW} more overallocated days
                </p>
              ) : null}
            </div>
          )}
        </>
      )}
    </section>
  );
}
