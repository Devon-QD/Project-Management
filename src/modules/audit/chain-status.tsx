import { ShieldAlert, ShieldCheck } from "lucide-react";

import { formatIsoDate } from "@/lib/format";
import type { AuditChainReport } from "@/lib/audit/chain";
import { cn } from "@/lib/utils";

const n = (x: number) => x.toLocaleString("en-US");
const day = (iso: string) => iso.slice(0, 10);

export function AuditChainBadge({ chain }: { chain: AuditChainReport }) {
  const label =
    chain.status === "intact"
      ? `Chain verified · ${n(chain.checked)} rows`
      : chain.status === "known_breaks"
        ? chain.verified_from_seq !== null
          ? `Chain verified from #${n(chain.verified_from_seq)} · ${n(chain.verified_rows)} rows`
          : "Chain verified with known breaks"
        : `Chain broken · ${n(chain.unexplained_count)} unexplained`;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium",
        chain.status === "intact" &&
          "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
        chain.status === "known_breaks" &&
          "bg-amber-500/10 text-amber-800 dark:text-amber-200",
        chain.status === "broken" && "bg-destructive/10 text-destructive"
      )}
      title={chain.summary}
    >
      {chain.ok ? (
        <ShieldCheck className="size-3.5" />
      ) : (
        <ShieldAlert className="size-3.5" />
      )}
      {label}
    </span>
  );
}

/** What the badge stands on: documented gaps, forks, unexplained breaks. */
export function AuditChainReportDetails({
  chain,
}: {
  chain: AuditChainReport;
}) {
  if (chain.status === "intact") return null;
  const purges = chain.purges.filter((p) => p.gaps > 0);
  return (
    <details className="border-border rounded-md border text-xs">
      <summary className="cursor-pointer px-3 py-2 font-medium">
        {chain.status === "broken"
          ? "Unexplained breaks in the hash chain"
          : "Known breaks in earlier history (no tampering found)"}
      </summary>
      <div className="text-muted-foreground space-y-2 px-3 pb-3">
        <p>{chain.summary}</p>
        <ul className="list-disc space-y-1.5 pl-5">
          {chain.unexplained.map((b) => (
            <li key={`${b.kind}-${b.seq}`} className="text-destructive">
              #{n(b.seq)} · {day(b.occurred_at)} ·{" "}
              {b.kind === "content"
                ? "stored hash does not match the row's contents"
                : `links to a row that is no longer in the table (previous row #${
                    b.previous_seq != null ? n(b.previous_seq) : "none"
                  })`}
            </li>
          ))}
          {chain.unexplained_count > chain.unexplained.length ? (
            <li className="text-destructive">
              …and {n(chain.unexplained_count - chain.unexplained.length)} more
            </li>
          ) : null}
          {purges.map((p) => (
            <li key={p.seq}>
              Documented purge (row #{n(p.seq)}, {day(p.occurred_at)}):{" "}
              {p.removed !== null ? `${n(p.removed)} rows` : "rows"} removed
              between #{n(p.from_seq)} and #{n(p.to_seq)}
              {p.from_date && p.to_date
                ? ` (${formatIsoDate(p.from_date)} to ${formatIsoDate(p.to_date)})`
                : ""}
              . {n(p.gaps)} later row(s) link to a removed row.
              {p.archive ? (
                <>
                  {" "}
                  Archive <code className="break-all">{p.archive}</code>
                  {p.archive_sha256 ? (
                    <>
                      , SHA-256{" "}
                      <code className="break-all">{p.archive_sha256}</code>
                    </>
                  ) : null}
                  .
                </>
              ) : null}
              {p.reason ? ` ${p.reason}` : ""}
            </li>
          ))}
          {chain.forks ? (
            <li>
              {n(chain.forks.rows)} row(s) between #{n(chain.forks.first_seq)} (
              {day(chain.forks.first_at)}) and #{n(chain.forks.last_seq)} (
              {day(chain.forks.last_at)}) were chained from an out-of-date head
              by a second app worker. Each one still hashes correctly and links
              to a real earlier row. Fixed in 1.4.1: writers now take a lock and
              read the head inside the insert.
            </li>
          ) : null}
        </ul>
      </div>
    </details>
  );
}
