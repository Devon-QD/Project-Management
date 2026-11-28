"use client";

import { ChevronRight, MonitorSmartphone } from "lucide-react";
import { Fragment, useState } from "react";

import {
  dataTableClass,
  dataTableEmptyClass,
  dataTableHeadClass,
  dataTableRowClass,
  dataTableTdClass,
  dataTableThClass,
} from "@/components/data-table-styles";
import { RoleAvatar } from "@/components/role-avatar";
import { floatSurfaceClass } from "@/components/ui/card";
import type { AuditEntry } from "@/lib/audit/query";
import { deviceLabelFromUserAgent } from "@/lib/audit/device-label";
import { cn } from "@/lib/utils";

const TZ = "America/Port_of_Spain";

function fmtWhen(iso: string) {
  return new Date(iso).toLocaleString("en-TT", {
    timeZone: TZ,
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function fmtValue(v: unknown) {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "string") return v;
  return JSON.stringify(v);
}

function verbTone(action: string, source: string) {
  if (source === "auth") return "bg-sky-500/10 text-sky-700 dark:text-sky-300";
  if (/delete|reject|denied|failed|revoke/.test(action))
    return "bg-destructive/10 text-destructive";
  if (/create|seed|insert|invite/.test(action))
    return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  return "bg-muted text-foreground/80";
}

function sessionUa(row: AuditEntry) {
  return row.session_id
    ? (row.session_user_agent ?? row.user_agent)
    : row.user_agent;
}

function sessionIp(row: AuditEntry) {
  return row.session_id ? (row.session_ip ?? row.ip) : row.ip;
}

function compactSessionLine(row: AuditEntry) {
  const ua = sessionUa(row);
  const ip = sessionIp(row);
  const parts: string[] = [];
  if (ua) parts.push(deviceLabelFromUserAgent(ua));
  if (ip) parts.push(ip);
  return parts.length ? parts.join(" · ") : null;
}

function SessionOnEntry({ row }: { row: AuditEntry }) {
  const ua = sessionUa(row);
  const ip = sessionIp(row);
  const device = ua ? deviceLabelFromUserAgent(ua) : null;
  const hasSession = Boolean(row.session_id);
  const hasCaptured = Boolean(ua || ip);

  return (
    <section
      aria-label="Session that performed this action"
      className="border-border bg-muted/30 border-b px-4 py-3"
    >
      <h4 className="text-muted-foreground mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
        <MonitorSmartphone className="size-3.5" aria-hidden />
        Session
      </h4>
      {hasSession ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
          <dt className="text-muted-foreground">Device</dt>
          <dd>{device ?? "Unknown device"}</dd>
          <dt className="text-muted-foreground">IP</dt>
          <dd className="font-mono break-all">{ip ?? "—"}</dd>
          <dt className="text-muted-foreground">Session id</dt>
          <dd className="font-mono break-all">{row.session_id}</dd>
          <dt className="text-muted-foreground">User agent</dt>
          <dd className="break-words">{ua ?? "—"}</dd>
        </dl>
      ) : (
        <div className="text-xs">
          <p className="text-muted-foreground">
            No session recorded for this entry.
          </p>
          {hasCaptured ? (
            <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
              {device ? (
                <>
                  <dt className="text-muted-foreground">Request device</dt>
                  <dd>{device}</dd>
                </>
              ) : null}
              {ip ? (
                <>
                  <dt className="text-muted-foreground">Request IP</dt>
                  <dd className="font-mono break-all">{ip}</dd>
                </>
              ) : null}
              {ua ? (
                <>
                  <dt className="text-muted-foreground">User agent</dt>
                  <dd className="break-words">{ua}</dd>
                </>
              ) : null}
            </dl>
          ) : null}
        </div>
      )}
    </section>
  );
}

function DiffView({ row }: { row: AuditEntry }) {
  const before = row.before_data ?? {};
  const after = row.after_data ?? {};
  const fields = row.changed_fields.length
    ? row.changed_fields
    : Array.from(new Set([...Object.keys(before), ...Object.keys(after)]));
  const meta = Object.entries(row.metadata ?? {}).filter(
    ([k, v]) => k !== "verb" && v !== null && v !== false && v !== ""
  );

  return (
    <div>
      <SessionOnEntry row={row} />
      <div className="grid gap-4 px-4 py-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <h4 className="text-muted-foreground mb-2 text-xs font-semibold tracking-wide uppercase">
            Field changes
          </h4>
          {fields.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              No field-level data for this event.
            </p>
          ) : (
            <table className="w-full table-fixed border-collapse text-left text-xs">
              <thead className="text-muted-foreground">
                <tr className="border-border border-b">
                  <th className="w-1/4 py-1.5 pr-3 font-medium">Field</th>
                  <th className="w-[37.5%] py-1.5 pr-3 font-medium">Before</th>
                  <th className="w-[37.5%] py-1.5 font-medium">After</th>
                </tr>
              </thead>
              <tbody>
                {fields.map((f) => (
                  <tr
                    key={f}
                    className="border-border/60 border-b align-top last:border-0"
                  >
                    <td className="py-1.5 pr-3 font-mono">{f}</td>
                    <td className="py-1.5 pr-3 break-words">
                      {f in before ? (
                        <span className="bg-destructive/10 text-destructive px-1 line-through decoration-1">
                          {fmtValue(before[f])}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="py-1.5 break-words">
                      {f in after ? (
                        <span className="bg-emerald-500/10 px-1 text-emerald-700 dark:text-emerald-300">
                          {fmtValue(after[f])}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted-foreground">Entity id</dt>
          <dd className="font-mono break-all">{row.entity_id ?? "—"}</dd>
          <dt className="text-muted-foreground">Source</dt>
          <dd>{row.source}</dd>
          {row.event_key ? (
            <>
              <dt className="text-muted-foreground">Event</dt>
              <dd className="font-mono">{row.event_key}</dd>
            </>
          ) : null}
          <dt className="text-muted-foreground">Actor email</dt>
          <dd className="break-all">{row.actor_email ?? "—"}</dd>
          {meta.map(([k, v]) => (
            <Fragment key={k}>
              <dt className="text-muted-foreground">{k.replace(/_/g, " ")}</dt>
              <dd className="break-words">{fmtValue(v)}</dd>
            </Fragment>
          ))}
          <dt className="text-muted-foreground">Hash</dt>
          <dd className="font-mono break-all opacity-70">
            {row.hash.slice(0, 16)}…
          </dd>
        </dl>
      </div>
    </div>
  );
}

export function AuditTable({
  rows,
  projectNames,
}: {
  rows: AuditEntry[];
  projectNames: Record<string, string>;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className={cn(floatSurfaceClass, "overflow-hidden")}>
      <div className="overflow-x-auto">
        <table className={cn(dataTableClass, "min-w-[960px]")}>
          <thead className={dataTableHeadClass}>
            <tr>
              <th
                className={cn(dataTableThClass, "w-8 pr-0")}
                aria-label="Expand"
              />
              <th className={dataTableThClass}>When</th>
              <th className={dataTableThClass}>User</th>
              <th className={dataTableThClass}>Action</th>
              <th className={dataTableThClass}>Entity</th>
              <th className={dataTableThClass}>Project</th>
              <th className={dataTableThClass}>Changes</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className={dataTableEmptyClass}>
                  No audit events match these filters.
                </td>
              </tr>
            ) : (
              rows.map((row) => {
                const isOpen = open.has(row.id);
                const sessionLine = compactSessionLine(row);
                return (
                  <Fragment key={row.id}>
                    <tr
                      className={cn(
                        dataTableRowClass,
                        "cursor-pointer",
                        isOpen && "bg-muted/40"
                      )}
                      onClick={() => toggle(row.id)}
                    >
                      <td className={cn(dataTableTdClass, "pr-0")}>
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-label={isOpen ? "Hide details" : "Show details"}
                          className="text-muted-foreground hover:text-foreground inline-flex"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggle(row.id);
                          }}
                        >
                          <ChevronRight
                            className={cn(
                              "size-4 transition-transform",
                              isOpen && "rotate-90"
                            )}
                          />
                        </button>
                      </td>
                      <td
                        className={cn(
                          dataTableTdClass,
                          "whitespace-nowrap tabular-nums"
                        )}
                      >
                        {fmtWhen(row.occurred_at)}
                      </td>
                      <td className={dataTableTdClass}>
                        <div className="flex items-center gap-2">
                          {row.actor_name || row.actor_email ? (
                            <RoleAvatar
                              name={row.actor_name ?? row.actor_email}
                              role={row.actor_role}
                              size="xs"
                            />
                          ) : null}
                          <div className="min-w-0">
                            <div className="font-medium">
                              {row.actor_name ??
                                row.actor_email ??
                                (row.source === "auth" ? "—" : "System")}
                            </div>
                            {row.actor_role ? (
                              <div className="text-muted-foreground text-xs">
                                {row.actor_role}
                              </div>
                            ) : null}
                            {sessionLine ? (
                              <div className="text-muted-foreground mt-0.5 text-xs">
                                {sessionLine}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className={dataTableTdClass}>
                        <span
                          className={cn(
                            "px-1.5 py-0.5 font-mono text-xs whitespace-nowrap",
                            verbTone(row.action, row.source)
                          )}
                        >
                          {row.action}
                        </span>
                      </td>
                      <td className={dataTableTdClass}>
                        <div className="text-muted-foreground text-xs">
                          {row.module} · {row.entity_type}
                        </div>
                        <div className="max-w-[16rem] truncate">
                          {row.entity_label ?? "—"}
                        </div>
                      </td>
                      <td
                        className={cn(
                          dataTableTdClass,
                          "max-w-[12rem] truncate"
                        )}
                      >
                        {row.project_id
                          ? (projectNames[row.project_id] ??
                            row.project_id.slice(0, 8))
                          : "—"}
                      </td>
                      <td
                        className={cn(
                          dataTableTdClass,
                          "text-muted-foreground max-w-[14rem] truncate text-xs"
                        )}
                      >
                        {row.changed_fields.length
                          ? row.changed_fields.join(", ")
                          : "—"}
                      </td>
                    </tr>
                    {isOpen ? (
                      <tr className="border-border border-b">
                        <td colSpan={7} className="bg-muted/20 p-0">
                          <DiffView row={row} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
