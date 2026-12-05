import {
  dataTableClass,
  dataTableEmptyClass,
  dataTableHeadClass,
  dataTableRowClass,
  dataTableTdClass,
  dataTableThClass,
} from "@/components/data-table-styles";
import { floatSurfaceClass } from "@/components/ui/card";
import type {
  AuditChainBreakKind,
  AuditChainBreakRow,
  AuditChainReport,
} from "@/lib/audit/chain";
import { cn } from "@/lib/utils";
import { AuditChainBadge } from "@/modules/audit/chain-status";

const n = (x: number) => x.toLocaleString("en-US");
/** Stored as UTC; shown as UTC so it matches the database. */
const utc = (iso: string) => `${iso.slice(0, 19).replace("T", " ")} UTC`;

const KIND_LABEL: Record<AuditChainBreakKind, string> = {
  stale_head: "Stale head",
  missing_predecessor: "Missing predecessor",
  content: "Hash mismatch",
};

function explain(b: AuditChainBreakRow) {
  switch (b.kind) {
    case "stale_head":
      return b.links_to_seq != null
        ? `Chained from #${n(b.links_to_seq)} instead of #${
            b.previous_seq != null ? n(b.previous_seq) : "—"
          }: a second app worker wrote from an out-of-date head.`
        : "Chained from an empty head (no previous hash): a second app worker started its own chain.";
    case "missing_predecessor":
      return b.purge_seq != null
        ? `Its predecessor was removed by the documented purge #${n(b.purge_seq)}.`
        : "Its predecessor is not in the table, and no purge accounts for it.";
    case "content":
      return "The stored hash does not match the row's contents: the row changed after it was written.";
  }
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "bad" }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-[0.7rem] font-semibold tracking-wide uppercase">
        {label}
      </dt>
      <dd
        className={cn(
          "font-heading mt-0.5 text-lg font-semibold tabular-nums",
          tone === "bad" && "text-destructive"
        )}
      >
        {value}
      </dd>
    </div>
  );
}

/** Settings → Audit → Chain check: every break in the hash chain, by day. */
export function AuditChainCheck({ chain }: { chain: AuditChainReport }) {
  const breaks = chain.breaks;
  const days = breaks?.days ?? [];
  const rows = breaks?.rows ?? [];
  const total = breaks?.total ?? 0;

  return (
    <>
      <section className={cn(floatSurfaceClass, "space-y-4 p-4 sm:p-5")}>
        <AuditChainBadge chain={chain} />
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Rows checked" value={n(chain.checked)} />
          <Stat label="Breaks" value={n(total)} />
          <Stat
            label="Unexplained"
            value={n(chain.unexplained_count)}
            tone={chain.unexplained_count ? "bad" : undefined}
          />
          <Stat
            label="Unbroken from"
            value={
              chain.verified_from_seq != null
                ? `#${n(chain.verified_from_seq)}`
                : "—"
            }
          />
        </dl>
        <p className="text-sm">{chain.summary}</p>
        {breaks?.first_at && breaks.last_at ? (
          <p className="text-muted-foreground text-sm">
            First break {utc(breaks.first_at)}; last break{" "}
            {utc(breaks.last_at)}.
          </p>
        ) : null}
        <p className="text-muted-foreground text-xs">
          Read-only. This check recomputes each row&apos;s SHA-256 hash and
          link and lists what does not match. It never changes or re-hashes
          audit rows.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="font-heading text-base font-semibold">Breaks by day</h2>
        <div className={cn(floatSurfaceClass, "overflow-hidden")}>
          <div className="overflow-x-auto">
            <table className={cn(dataTableClass, "min-w-[720px]")}>
              <thead className={dataTableHeadClass}>
                <tr>
                  <th className={dataTableThClass}>Day (UTC)</th>
                  <th className={cn(dataTableThClass, "text-right")}>Stale head</th>
                  <th className={cn(dataTableThClass, "text-right")}>Missing predecessor</th>
                  <th className={cn(dataTableThClass, "text-right")}>Hash mismatch</th>
                  <th className={cn(dataTableThClass, "text-right")}>Unexplained</th>
                  <th className={cn(dataTableThClass, "text-right")}>Total</th>
                  <th className={dataTableThClass}>Rows</th>
                </tr>
              </thead>
              <tbody>
                {days.length === 0 ? (
                  <tr>
                    <td colSpan={7} className={dataTableEmptyClass}>
                      No breaks: every row links to the one before it.
                    </td>
                  </tr>
                ) : (
                  days.map((d) => (
                    <tr key={d.day} className={dataTableRowClass}>
                      <td className={cn(dataTableTdClass, "font-medium tabular-nums")}>
                        {d.day}
                      </td>
                      <td className={cn(dataTableTdClass, "text-right tabular-nums")}>
                        {n(d.stale_head)}
                      </td>
                      <td className={cn(dataTableTdClass, "text-right tabular-nums")}>
                        {n(d.missing_predecessor)}
                      </td>
                      <td className={cn(dataTableTdClass, "text-right tabular-nums")}>
                        {n(d.content)}
                      </td>
                      <td
                        className={cn(
                          dataTableTdClass,
                          "text-right tabular-nums",
                          d.unexplained > 0 && "text-destructive font-semibold"
                        )}
                      >
                        {n(d.unexplained)}
                      </td>
                      <td className={cn(dataTableTdClass, "text-right font-semibold tabular-nums")}>
                        {n(d.total)}
                      </td>
                      <td className={cn(dataTableTdClass, "text-muted-foreground tabular-nums")}>
                        #{n(d.first_seq)}–#{n(d.last_seq)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {days.length > 1 ? (
                <tfoot>
                  <tr className="border-border border-t font-semibold">
                    <td className={dataTableTdClass}>All days</td>
                    {(["stale_head", "missing_predecessor", "content", "unexplained", "total"] as const).map(
                      (k) => (
                        <td key={k} className={cn(dataTableTdClass, "text-right tabular-nums")}>
                          {n(days.reduce((sum, d) => sum + d[k], 0))}
                        </td>
                      )
                    )}
                    <td className={dataTableTdClass} />
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        </div>
      </section>

      {rows.length ? (
        <section className="space-y-2">
          <h2 className="font-heading text-base font-semibold">
            Every break{" "}
            <span className="text-muted-foreground text-sm font-normal">
              ({rows.length < total
                ? `first ${n(rows.length)} of ${n(total)}`
                : n(total)}
              , oldest first)
            </span>
          </h2>
          <div className={cn(floatSurfaceClass, "overflow-hidden")}>
            <div className="overflow-x-auto">
              <table className={cn(dataTableClass, "min-w-[880px]")}>
                <thead className={dataTableHeadClass}>
                  <tr>
                    <th className={dataTableThClass}>Row</th>
                    <th className={dataTableThClass}>When</th>
                    <th className={dataTableThClass}>Action</th>
                    <th className={dataTableThClass}>Break</th>
                    <th className={dataTableThClass}>Explanation</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((b) => (
                    <tr key={b.seq} className={dataTableRowClass}>
                      <td className={cn(dataTableTdClass, "font-mono text-xs tabular-nums")}>
                        #{n(b.seq)}
                      </td>
                      <td className={cn(dataTableTdClass, "text-xs whitespace-nowrap tabular-nums")}>
                        {utc(b.occurred_at)}
                      </td>
                      <td className={cn(dataTableTdClass, "font-mono text-xs")}>{b.action}</td>
                      <td className={dataTableTdClass}>
                        <span
                          className={cn(
                            "inline-flex rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap",
                            b.explained
                              ? "bg-amber-500/10 text-amber-800 dark:text-amber-200"
                              : "bg-destructive/10 text-destructive"
                          )}
                        >
                          {KIND_LABEL[b.kind]}
                          {b.explained ? "" : " · unexplained"}
                        </span>
                      </td>
                      <td className={cn(dataTableTdClass, "text-muted-foreground text-xs")}>
                        {explain(b)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      ) : null}
    </>
  );
}
