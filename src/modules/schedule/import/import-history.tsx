"use client";

import { History } from "lucide-react";
import { useEffect, useState } from "react";

import { usePendingAction } from "@/hooks/use-pending-action";
import type { ImportChangeSummary } from "@/modules/schedule/import/change-summary";
import { importHistoryAction } from "@/modules/schedule/import/actions";

type Row = Awaited<ReturnType<typeof importHistoryAction>>[number];

const fmtDate = (iso: string | null) =>
  iso
    ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "America/Port_of_Spain",
      })
    : "—";

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Port_of_Spain",
  });

function shift(days: number | null) {
  if (days == null || days === 0) return "no change";
  return days > 0 ? `${days} day(s) later` : `${-days} day(s) earlier`;
}

function SummaryLine({ s }: { s: ImportChangeSummary }) {
  const bits = [
    s.added ? `${s.added} added` : null,
    s.moved ? `${s.moved} moved` : null,
    s.removed ? `${s.removed} removed` : null,
    s.progressChanged ? `${s.progressChanged} progress updates` : null,
  ].filter(Boolean);
  return (
    <span>
      {bits.length ? bits.join(" · ") : "No task changes"}
      {s.projectFinishShiftDays ? (
        <span className={s.projectFinishShiftDays > 0 ? "text-destructive" : "text-emerald-700 dark:text-emerald-400"}>
          {" "}
          · finish {shift(s.projectFinishShiftDays)}
        </span>
      ) : null}
    </span>
  );
}

function Detail({ s }: { s: ImportChangeSummary }) {
  return (
    <div className="space-y-2 pl-1 text-xs" data-import-history-detail>
      <p>
        Project finish: {fmtDate(s.projectFinishBefore)} → <strong>{fmtDate(s.projectFinishAfter)}</strong> ({shift(s.projectFinishShiftDays)})
      </p>
      {s.movedTasks.length ? (
        <table className="w-full text-left">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-0.5 pr-2 font-normal">Moved task</th>
              <th className="py-0.5 pr-2 font-normal">Start</th>
              <th className="py-0.5 pr-2 font-normal">Finish</th>
              <th className="py-0.5 font-normal">Shift</th>
            </tr>
          </thead>
          <tbody>
            {s.movedTasks.slice(0, 30).map((m, i) => (
              <tr key={`${m.name}-${i}`} className="border-t">
                <td className="py-0.5 pr-2">{m.wbs ? `${m.wbs} ` : ""}{m.name}</td>
                <td className="py-0.5 pr-2 whitespace-nowrap">{fmtDate(m.startBefore)} → {fmtDate(m.startAfter)}</td>
                <td className="py-0.5 pr-2 whitespace-nowrap">{fmtDate(m.finishBefore)} → {fmtDate(m.finishAfter)}</td>
                <td className="py-0.5 whitespace-nowrap">{shift(m.finishShiftDays)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {s.addedTasks.length ? (
        <p><span className="text-muted-foreground">Added:</span> {s.addedTasks.slice(0, 20).map((t) => t.name).join(", ")}{s.added > 20 ? `, +${s.added - 20} more` : ""}</p>
      ) : null}
      {s.removedTasks.length ? (
        <p><span className="text-muted-foreground">Removed:</span> {s.removedTasks.slice(0, 20).map((t) => t.name).join(", ")}{s.removed > 20 ? `, +${s.removed - 20} more` : ""}</p>
      ) : null}
      {s.progressTasks.length ? (
        <p><span className="text-muted-foreground">Progress:</span> {s.progressTasks.slice(0, 12).map((t) => `${t.name} ${t.before}→${t.after}%`).join(", ")}</p>
      ) : null}
      {s.truncated ? <p className="text-muted-foreground">Showing the largest changes only.</p> : null}
    </div>
  );
}

/** Schedule page: what each past import changed. Loads only when opened. */
export function ImportHistory({
  projectId,
  count,
  defaultOpen = false,
}: {
  projectId: string;
  count: number;
  /** In a drawer: show the list straight away. */
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [pending, start] = usePendingAction();
  useEffect(() => {
    if (defaultOpen) start(async () => setRows(await importHistoryAction(projectId)));
  }, [defaultOpen, projectId, start]);
  if (count === 0) return null;

  return (
    <div className="text-sm" data-import-history>
      {defaultOpen ? null : <button
        type="button"
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs"
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next && !rows) start(async () => setRows(await importHistoryAction(projectId)));
        }}
      >
        <History className="size-3.5" />
        Import history ({count})
      </button>}
      {open ? (
        <div className={defaultOpen ? "rounded-lg border" : "mt-2 rounded-lg border"}>
          {pending && !rows ? <p className="text-muted-foreground p-3 text-xs">Loading…</p> : null}
          <ul className="divide-y">
            {(rows ?? []).map((r) => (
              <li key={r.id} className="p-2.5">
                <button
                  type="button"
                  className="w-full text-left"
                  aria-expanded={expanded === r.id}
                  onClick={() => setExpanded(expanded === r.id ? null : r.id)}
                >
                  {r.update_no != null || r.data_date ? (
                    <p className="text-xs font-semibold" data-import-history-update>
                      {r.update_no != null ? `Update ${r.update_no}` : "Update"}
                      {r.data_date ? ` · data date ${fmtDate(r.data_date)}` : ""}
                      {r.progress_from === "app" ? (
                        <span className="text-muted-foreground font-normal"> · progress kept from this app</span>
                      ) : null}
                    </p>
                  ) : null}
                  <p className="text-xs">
                    <span className="font-medium">{r.filename}</span>
                    <span className="text-muted-foreground"> · {r.mode} · {fmtWhen(r.created_at)} · {r.created_by_name}</span>
                    {r.undone_at ? <span className="text-muted-foreground"> · undone</span> : null}
                  </p>
                  <p className="text-xs">
                    {r.summary ? <SummaryLine s={r.summary} /> : <span className="text-muted-foreground">{r.created_count} task(s) created (no change detail for older imports)</span>}
                  </p>
                </button>
                {expanded === r.id && r.summary ? <div className="mt-2"><Detail s={r.summary} /></div> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
