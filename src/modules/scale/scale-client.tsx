"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate, formatMoney } from "@/lib/format";
import {
  addComplianceAction,
  applyImportAction,
  createApiKeyAction,
  createIncidentAction,
  createPayAppAction,
  createWebhookAction,
  queueImportAction,
  submitPayAppAction,
  syncOfflineDraftsAction,
  testWebhookAction,
} from "@/modules/scale/actions";
import { statusLabel } from "@/lib/status-label";

type Bundle = Awaited<
  ReturnType<typeof import("@/modules/scale/actions").scaleBundleAction>
>;

const TABS = ["import", "compliance", "safety", "payments", "api", "drafts"] as const;

const TAB_LABEL: Record<(typeof TABS)[number], string> = {
  import: "Schedule import",
  compliance: "Subcontractor documents",
  safety: "Safety incidents",
  payments: "Payment applications",
  api: "API and webhooks",
  drafts: "Saved drafts",
};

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
    return (TABS as readonly string[]).includes(t ?? "") ? (t as (typeof TABS)[number]) : "import";
  });
  const [data, setData] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const projectId = initial.projectId;
  const projectField = <input type="hidden" name="project_id" value={projectId} />;
  const [apiSecret, setApiSecret] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const canEdit = role !== "Viewer";
  // Diaries now keep their own draft on the phone; older drafts stay reachable.
  const tabs = TABS.filter((t) => t !== "drafts" || data.drafts.length > 0);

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
          className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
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
        {tabs.map((t) => (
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
            {TAB_LABEL[t]}
          </button>
        ))}
      </nav>

      {tab === "drafts" ? (
        <Section title="Saved drafts">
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
        <Section title="Schedule import">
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
                Excel and CSV files can carry WBS, parent, predecessors, % complete,
                resource and constraint columns. For Microsoft Project (.mpp) and
                Primavera (.xer) files, use the project&apos;s Schedule page.
              </p>
            </form>
          ) : (
            <p className="text-muted-foreground mb-4 text-sm">
              You do not have permission to import schedules.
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
                  · {statusLabel(j.status)} — {j.summary}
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
                className="border-input bg-background h-9 rounded-md border px-3 text-sm"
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
                · {c.doc_type} · expires {formatDate(c.expiry_date)} · {statusLabel(c.status)}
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
                {i.title} · {i.severity} · {statusLabel(i.status)}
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
                Add application
              </Button>
            </form>
          ) : null}
          <ul className="space-y-2 text-sm">
            {data.payApps.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 border-b py-2">
                <span>
                  {p.number} · {p.period} · {formatMoney(p.amount_base)} (retention{" "}
                  {formatMoney(p.retention_base)}) ·{" "}
                  {statusLabel(p.status)}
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

      {tab === "api" ? (
        <Section title="API and webhooks">
          <p className="text-muted-foreground text-xs">
            For your IT team: read-only access under /api/v1, and test messages to a
            web address of yours.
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
                {formatDate(d.attempted_at, { withTime: true })}: {d.event_key} · {statusLabel(d.status)}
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
