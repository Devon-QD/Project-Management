"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { IntegrationView } from "@/modules/scale/integrations";
import {
  addComplianceAction,
  connectIntegrationAction,
  disconnectIntegrationAction,
  applyImportAction,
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

type ProjectOption = { id: string; name: string; code: string };

export function ScaleClient({
  initial,
  role,
  projects,
  companies,
  canImport = false,
}: {
  initial: Bundle;
  role: string;
  projects: ProjectOption[];
  companies: { id: string; name: string }[];
  /** schedule.import — Scale Excel/CSV/XML import tab. */
  canImport?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<(typeof TABS)[number]>(() => {
    const t = searchParams.get("tab");
    return (TABS as readonly string[]).includes(t ?? "") ? (t as (typeof TABS)[number]) : "pwa";
  });
  const [data, setData] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const projectId = initial.projectId;
  const projectField = <input type="hidden" name="project_id" value={projectId} />;
  const [apiSecret, setApiSecret] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const canEdit = role !== "Viewer";

  function refresh(next: Partial<Bundle>) {
    setData((d) => ({ ...d, ...next }));
  }

  function check(res: { ok: boolean; error?: string }) {
    setError(res.ok ? null : (res.error ?? "Something went wrong"));
    return res.ok;
  }

  return (
    <div className="space-y-4">
      <label className="flex max-w-md items-center gap-2 text-sm">
        <span className="text-muted-foreground shrink-0">Project</span>
        <select
          value={projectId}
          onChange={(e) => router.push(`/settings/scale?project=${e.target.value}&tab=${tab}`)}
          className="border-input bg-background h-9 w-full rounded-none border px-2 text-sm"
          aria-label="Project for drafts, imports, safety and payment applications"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code ? `${p.code} · ` : ""}
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {error ? <p className="text-destructive text-sm">{error}</p> : null}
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
                  if (check(res) && res.ok) refresh({ drafts: [res.row, ...data.drafts] });
                })
              }
            >
              {projectField}
              <select
                name="kind"
                defaultValue="daily_log"
                aria-label="Draft type"
                className="border-input bg-background h-9 w-32 rounded-none border px-3 text-sm"
              >
                <option value="daily_log">Daily log</option>
              </select>
              <Input name="body" placeholder="Daily log summary" required maxLength={5000} className="flex-1" />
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
                const res = await syncOfflineDraftsAction(data.projectId);
                if (check(res) && res.ok) {
                  refresh({ drafts: res.drafts });
                  setNotice(
                    `${res.created} draft(s) saved as daily logs` +
                      (res.failed ? `, ${res.failed} could not sync.` : ".")
                  );
                }
              })
            }
          >
            Sync drafts to daily logs
          </Button>
          {notice ? <p className="text-muted-foreground mt-2 text-sm">{notice}</p> : null}
          <ul className="mt-3 space-y-1 text-sm">
            {data.drafts.map((d) => (
              <li key={d.id}>
                {d.kind === "daily_log" ? "Daily log" : d.kind}: {d.body} ·{" "}
                {d.synced_entity_id ? (
                  <a
                    href={`/projects/${d.project_id}/field/daily-logs`}
                    className="text-primary underline-offset-2 hover:underline"
                  >
                    synced
                  </a>
                ) : d.sync_error ? (
                  <span className="text-destructive">{d.sync_error}</span>
                ) : (
                  "pending"
                )}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "import" ? (
        <Section title="Excel / MS Project import">
          {canImport ? (
            <form
              className="mb-4 flex max-w-lg flex-wrap gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await queueImportAction(fd);
                  if (check(res) && res.ok) refresh({ imports: [res.row, ...data.imports] });
                })
              }
            >
              {projectField}
              <Input
                name="file"
                type="file"
                accept=".xlsx,.csv,.xml"
                required
                aria-label="Schedule file"
                className="flex-1"
              />
              <Button type="submit" disabled={pending}>
                Upload &amp; parse
              </Button>
              <p className="text-muted-foreground w-full text-xs">
                Excel / CSV now map WBS, Parent, Predecessors (3FS+2d), %, Resource and
                Constraint when those columns exist (missing columns stay listed as
                unsupported). XML is the same engine as Project → Schedule. Native .mpp /
                .mpx and other MPXJ binaries are on Project → Schedule (Java → MSPDI
                wizard). P6 XER is on Schedule import (Node mapper). No native .mpp
                write. Applying here still creates tasks in the selected project.
                Requires <code>schedule.import</code>.
              </p>
            </form>
          ) : (
            <p className="text-muted-foreground mb-4 text-sm">
              Schedule import needs the <code>schedule.import</code> permission.
            </p>
          )}
          <ul className="space-y-2 text-sm">
            {data.imports.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center gap-2 border-b py-2">
                <span>
                  {j.kind} ·{" "}
                  {j.file_id ? (
                    <a
                      href={`/api/files/${j.file_id}?download=1`}
                      className="text-primary underline-offset-2 hover:underline"
                    >
                      {j.filename}
                    </a>
                  ) : (
                    j.filename
                  )}{" "}
                  · {j.status} — {j.summary}
                </span>
                {canImport && j.status === "parsed" ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const res = await applyImportAction(j.id);
                        if (check(res) && res.ok)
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
          <IntegrationPanel
            kind="calendar"
            providers={["outlook", "google"]}
            accountHint="Mailbox or calendar ID"
            row={data.calendar}
            canEdit={canEdit}
            pending={pending}
            onConnect={(fd) =>
              start(async () => {
                const res = await connectIntegrationAction(fd);
                if (check(res) && res.ok) refresh({ calendar: res.row });
              })
            }
            onDisconnect={() =>
              start(async () => {
                const res = await disconnectIntegrationAction("calendar");
                if (check(res) && res.ok) refresh({ calendar: res.row });
              })
            }
          />
        </Section>
      ) : null}

      {tab === "accounting" ? (
        <Section title="Accounting integration">
          <IntegrationPanel
            kind="accounting"
            providers={["quickbooks", "xero", "sage"]}
            accountHint="Company / tenant / realm ID"
            row={data.accounting}
            canEdit={canEdit}
            pending={pending}
            onConnect={(fd) =>
              start(async () => {
                const res = await connectIntegrationAction(fd);
                if (check(res) && res.ok) refresh({ accounting: res.row });
              })
            }
            onDisconnect={() =>
              start(async () => {
                const res = await disconnectIntegrationAction("accounting");
                if (check(res) && res.ok) refresh({ accounting: res.row });
              })
            }
          />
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
                className="border-input bg-background h-9 rounded-none border px-2 text-sm"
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
                  if (check(res) && res.ok)
                    refresh({ compliance: [res.row, ...data.compliance] });
                })
              }
            >
              <select
                name="company_id"
                required
                defaultValue=""
                aria-label="Company"
                className="border-input bg-background h-9 rounded-none border px-3 text-sm"
              >
                <option value="" disabled>
                  Company…
                </option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <Input name="doc_type" placeholder="Document type" required maxLength={120} />
              <Input name="expiry_date" type="date" required />
              <Button type="submit" disabled={pending}>
                Add document
              </Button>
            </form>
          ) : null}
          <ul className="space-y-1 text-sm">
            {data.compliance.map((c) => (
              <li key={c.id}>
                {c.company_id ? (
                  <a
                    href={`/directory/${c.company_id}`}
                    className="text-primary underline-offset-2 hover:underline"
                  >
                    {c.company_name}
                  </a>
                ) : (
                  <span title="Not linked to a directory company">{c.company_name}</span>
                )}{" "}
                · {c.doc_type} · {c.expiry_date} · {c.status}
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
                  if (check(res) && res.ok)
                    refresh({ incidents: [res.row, ...data.incidents] });
                })
              }
            >
              {projectField}
              <Input name="title" placeholder="Incident" required className="flex-1" />
              <select
                name="severity"
                className="border-input bg-background h-9 rounded-none border px-2 text-sm"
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
          <p className="text-muted-foreground mb-3 text-xs">
            On FIDIC projects, Statements and certificates live under the project Payments tab.
          </p>
          {canEdit ? (
            <form
              className="mb-4 flex max-w-lg flex-wrap gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await createPayAppAction(fd);
                  if (check(res) && res.ok) refresh({ payApps: [res.row, ...data.payApps] });
                })
              }
            >
              {projectField}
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

function IntegrationPanel({
  kind,
  providers,
  accountHint,
  row,
  canEdit,
  pending,
  onConnect,
  onDisconnect,
}: {
  kind: "calendar" | "accounting";
  providers: string[];
  accountHint: string;
  row: IntegrationView | null;
  canEdit: boolean;
  pending: boolean;
  onConnect: (fd: FormData) => void;
  onDisconnect: () => void;
}) {
  const status = !row
    ? "Not connected"
    : row.status === "connected" && row.has_credentials
      ? "Connected · credentials stored encrypted"
      : row.status === "connected"
        ? "Credentials unreadable — reconnect"
        : row.status === "needs_credentials"
          ? "Connected without credentials (legacy) — reconnect"
          : "Disconnected";
  return (
    <div className="space-y-3">
      <p className="text-sm">
        {row ? <span className="capitalize">{row.provider}</span> : null}
        {row ? " · " : null}
        {status}
        {row?.account_label ? ` · ${row.account_label}` : ""}
        {row?.connected_at && row.status === "connected"
          ? ` · since ${row.connected_at.slice(0, 10)}${row.connected_by ? ` by ${row.connected_by}` : ""}`
          : ""}
        {row?.last_sync_at ? ` · last sync ${row.last_sync_at.slice(0, 16).replace("T", " ")}` : ""}
      </p>
      {row?.last_error ? <p className="text-destructive text-sm">{row.last_error}</p> : null}
      {canEdit ? (
        <form key={row?.updated_at ?? "new"} action={onConnect} className="grid max-w-lg gap-2">
          <input type="hidden" name="kind" value={kind} />
          <select
            name="provider"
            defaultValue={row?.provider && providers.includes(row.provider) ? row.provider : providers[0]}
            aria-label="Provider"
            className="border-input bg-background h-9 rounded-none border px-3 text-sm capitalize"
          >
            {providers.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <Input name="account_label" placeholder={accountHint} defaultValue={row?.account_label ?? ""} />
          <Input
            name="credential"
            type="password"
            placeholder={row?.has_credentials ? "Replace API token" : "API token / credential"}
            autoComplete="new-password"
            required
          />
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>
              {row?.status === "connected" ? "Update connection" : "Connect"}
            </Button>
            {row && row.status !== "disconnected" ? (
              <Button type="button" variant="destructive" disabled={pending} onClick={onDisconnect}>
                Disconnect
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
    </div>
  );
}
