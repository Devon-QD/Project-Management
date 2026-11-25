"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  addComplianceAction,
  applyImportAction,
  connectAccountingAction,
  connectCalendarAction,
  createApiKeyAction,
  createIncidentAction,
  createPayAppAction,
  createWebhookAction,
  queueImportAction,
  refreshRatesAction,
  saveCustomReportAction,
  saveOfflineDraftAction,
  submitPayAppAction,
  syncOfflineDraftsAction,
  testWebhookAction,
} from "@/modules/scale/actions";

type Bundle = Awaited<
  ReturnType<typeof import("@/modules/scale/actions").scaleBundleAction>
>;

const TABS = [
  "pwa",
  "import",
  "calendar",
  "accounting",
  "reports",
  "compliance",
  "safety",
  "payments",
  "fx",
  "api",
] as const;

export function ScaleClient({
  initial,
  role,
}: {
  initial: Bundle;
  role: string;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("pwa");
  const [data, setData] = useState(initial);
  const [apiSecret, setApiSecret] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const canEdit = role !== "Viewer";

  function refresh(next: Partial<Bundle>) {
    setData((d) => ({ ...d, ...next }));
  }

  return (
    <div className="space-y-4">
      <nav className="flex flex-wrap gap-2 text-sm">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={
              tab === t
                ? "font-semibold underline"
                : "text-muted-foreground hover:text-foreground"
            }
          >
            {t}
          </button>
        ))}
      </nav>

      {tab === "pwa" ? (
        <Section title="PWA · push · offline drafts">
          <p className="text-muted-foreground text-sm">
            Installable via manifest; service worker caches shell; push handler
            stubbed. Save drafts while offline, sync when back.
          </p>
          {canEdit ? (
            <form
              className="mb-4 flex max-w-lg gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await saveOfflineDraftAction(fd);
                  if (res.ok) refresh({ drafts: [res.row, ...data.drafts] });
                })
              }
            >
              <Input name="kind" defaultValue="daily_log" className="w-32" />
              <Input name="body" placeholder="Draft body" required className="flex-1" />
              <Button type="submit" disabled={pending}>
                Save draft
              </Button>
            </form>
          ) : null}
          <Button
            type="button"
            variant="outline"
            disabled={pending || !canEdit}
            onClick={() =>
              start(async () => {
                await syncOfflineDraftsAction();
                refresh({
                  drafts: data.drafts.map((d) => ({ ...d, synced: true })),
                });
              })
            }
          >
            Sync drafts
          </Button>
          <ul className="mt-3 space-y-1 text-sm">
            {data.drafts.map((d) => (
              <li key={d.id}>
                {d.kind}: {String(d.payload.body)} ·{" "}
                {d.synced ? "synced" : "pending"}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "import" ? (
        <Section title="Excel / MS Project import">
          {canEdit ? (
            <form
              className="mb-4 flex max-w-lg flex-wrap gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await queueImportAction(fd);
                  if (res.ok) refresh({ imports: [res.row, ...data.imports] });
                })
              }
            >
              <select
                name="kind"
                className="border-input bg-background h-9 rounded-md border px-2 text-sm"
                defaultValue="excel"
              >
                <option value="excel">Excel</option>
                <option value="msp_xml">MS Project XML</option>
              </select>
              <Input name="filename" placeholder="schedule.xlsx" required className="flex-1" />
              <Button type="submit" disabled={pending}>
                Queue parse
              </Button>
            </form>
          ) : null}
          <ul className="space-y-2 text-sm">
            {data.imports.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center gap-2 border-b py-2">
                <span>
                  {j.kind} · {j.filename} · {j.status} — {j.summary}
                </span>
                {canEdit && j.status === "parsed" ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const res = await applyImportAction(j.id);
                        if (res.ok)
                          refresh({
                            imports: data.imports.map((x) =>
                              x.id === j.id ? res.row : x
                            ),
                          });
                      })
                    }
                  >
                    Apply
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "calendar" ? (
        <Section title="Calendar sync">
          <p className="text-sm">
            {data.calendar.provider} ·{" "}
            {data.calendar.connected ? "connected" : "disconnected"}
            {data.calendar.last_sync_at
              ? ` · last ${data.calendar.last_sync_at}`
              : ""}
          </p>
          {canEdit ? (
            <div className="mt-3 flex gap-2">
              <Button
                type="button"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const res = await connectCalendarAction("outlook");
                    if (res.ok) refresh({ calendar: res.row });
                  })
                }
              >
                Connect Outlook
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const res = await connectCalendarAction("google");
                    if (res.ok) refresh({ calendar: res.row });
                  })
                }
              >
                Connect Google
              </Button>
            </div>
          ) : null}
        </Section>
      ) : null}

      {tab === "accounting" ? (
        <Section title="Accounting integration">
          <p className="text-sm">
            {data.accounting.provider} ·{" "}
            {data.accounting.connected ? "connected" : "disconnected"}
          </p>
          {canEdit ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {(["quickbooks", "xero", "sage"] as const).map((p) => (
                <Button
                  key={p}
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const res = await connectAccountingAction(p);
                      if (res.ok) refresh({ accounting: res.row });
                    })
                  }
                >
                  Connect {p}
                </Button>
              ))}
            </div>
          ) : null}
        </Section>
      ) : null}

      {tab === "reports" ? (
        <Section title="Custom report builder">
          {canEdit ? (
            <form
              className="mb-4 grid max-w-lg gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await saveCustomReportAction(fd);
                  if (res.ok)
                    refresh({
                      customReports: [res.row, ...data.customReports],
                    });
                })
              }
            >
              <Input name="name" placeholder="Report name" required />
              <Input name="data_source" defaultValue="tasks" />
              <Input name="columns" defaultValue="title,status,progress" />
              <Input name="filters" placeholder="status=in_progress" />
              <select
                name="chart"
                className="border-input bg-background h-9 rounded-md border px-2 text-sm"
                defaultValue="table"
              >
                <option value="table">Table</option>
                <option value="bar">Bar</option>
                <option value="line">Line</option>
              </select>
              <Button type="submit" disabled={pending}>
                Save definition
              </Button>
            </form>
          ) : null}
          <ul className="space-y-1 text-sm">
            {data.customReports.map((r) => (
              <li key={r.id}>
                {r.name} · {r.data_source} · {r.columns.join(", ")} · {r.chart}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "compliance" ? (
        <Section title="Subcontractor compliance">
          {canEdit ? (
            <form
              className="mb-4 grid max-w-lg gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await addComplianceAction(fd);
                  if (res.ok)
                    refresh({ compliance: [res.row, ...data.compliance] });
                })
              }
            >
              <Input name="company_name" placeholder="Company" required />
              <Input name="doc_type" placeholder="Doc type" required />
              <Input name="expiry_date" type="date" required />
              <Button type="submit" disabled={pending}>
                Add document
              </Button>
            </form>
          ) : null}
          <ul className="space-y-1 text-sm">
            {data.compliance.map((c) => (
              <li key={c.id}>
                {c.company_name} · {c.doc_type} · {c.expiry_date} · {c.status}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "safety" ? (
        <Section title="Safety incidents">
          {canEdit ? (
            <form
              className="mb-4 flex max-w-lg flex-wrap gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await createIncidentAction(fd);
                  if (res.ok)
                    refresh({ incidents: [res.row, ...data.incidents] });
                })
              }
            >
              <Input name="title" placeholder="Incident" required className="flex-1" />
              <select
                name="severity"
                className="border-input bg-background h-9 rounded-md border px-2 text-sm"
                defaultValue="medium"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
              <Button type="submit" disabled={pending}>
                Report
              </Button>
            </form>
          ) : null}
          <ul className="space-y-1 text-sm">
            {data.incidents.map((i) => (
              <li key={i.id}>
                {i.title} · {i.severity} · {i.status}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "payments" ? (
        <Section title="Payment applications">
          {canEdit ? (
            <form
              className="mb-4 flex max-w-lg flex-wrap gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await createPayAppAction(fd);
                  if (res.ok) refresh({ payApps: [res.row, ...data.payApps] });
                })
              }
            >
              <Input name="period" placeholder="2026-11" required className="w-28" />
              <Input
                name="amount_base"
                type="number"
                placeholder="Amount TT$"
                required
                className="w-36"
              />
              <Button type="submit" disabled={pending}>
                Draft PA
              </Button>
            </form>
          ) : null}
          <ul className="space-y-2 text-sm">
            {data.payApps.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 border-b py-2">
                <span>
                  {p.number} · {p.period} · {p.amount_base} (ret {p.retention_base}) ·{" "}
                  {p.status}
                </span>
                {canEdit && p.status === "draft" ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const res = await submitPayAppAction(p.id);
                        if (res.ok)
                          refresh({
                            payApps: data.payApps.map((x) =>
                              x.id === p.id ? res.row : x
                            ),
                          });
                      })
                    }
                  >
                    Submit
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "fx" ? (
        <Section title="Exchange-rate feed">
          <Button
            type="button"
            disabled={pending || !canEdit}
            onClick={() =>
              start(async () => {
                const res = await refreshRatesAction();
                if (res.ok) refresh({ rates: res.rates });
              })
            }
          >
            Refresh feed
          </Button>
          <ul className="mt-3 space-y-1 text-sm">
            {data.rates.map((r) => (
              <li key={r.id}>
                1 {r.quote} = {r.rate} {r.base} · {r.source} · {r.as_of}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "api" ? (
        <Section title="Public API & webhooks">
          <p className="text-muted-foreground text-xs">
            REST under /api/v1 · hashed API keys · HMAC webhook secrets (local).
          </p>
          {canEdit ? (
            <>
              <form
                className="mb-3 flex max-w-lg gap-2"
                action={(fd) =>
                  start(async () => {
                    const res = await createApiKeyAction(fd);
                    if (res.ok) {
                      setApiSecret(res.secret);
                      refresh({ apiKeys: [res.key as Bundle["apiKeys"][number], ...data.apiKeys] });
                    }
                  })
                }
              >
                <Input name="name" placeholder="Key name" required className="flex-1" />
                <Button type="submit" disabled={pending}>
                  Create key
                </Button>
              </form>
              {apiSecret ? (
                <p className="mb-3 text-xs break-all text-amber-800">
                  Copy once: {apiSecret}
                </p>
              ) : null}
              <form
                className="mb-3 flex max-w-lg gap-2"
                action={(fd) =>
                  start(async () => {
                    const res = await createWebhookAction(fd);
                    if (res.ok)
                      refresh({ webhooks: [res.row, ...data.webhooks] });
                  })
                }
              >
                <Input
                  name="url"
                  placeholder="https://example.com/hooks"
                  required
                  className="flex-1"
                />
                <Button type="submit" disabled={pending}>
                  Add webhook
                </Button>
              </form>
            </>
          ) : null}
          <ul className="space-y-1 text-sm">
            {data.apiKeys.map((k) => (
              <li key={k.id}>
                {k.name} · {k.prefix}… · {k.scopes.join(",")}
              </li>
            ))}
          </ul>
          <ul className="mt-3 space-y-2 text-sm">
            {data.webhooks.map((w) => (
              <li key={w.id} className="flex flex-wrap items-center gap-2">
                <span>
                  {w.url} · {w.enabled ? "on" : "off"}
                </span>
                {canEdit ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const res = await testWebhookAction(w.id);
                        if (res.ok)
                          refresh({
                            deliveries: [res.delivery, ...data.deliveries],
                          });
                      })
                    }
                  >
                    Test ping
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          <ul className="text-muted-foreground mt-2 space-y-1 text-xs">
            {data.deliveries.map((d) => (
              <li key={d.id}>
                {d.attempted_at}: {d.event_key} · {d.status}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}
