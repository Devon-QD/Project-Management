"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  approveAiSummaryAction,
  generateAiSummaryAction,
  invitePortalUserAction,
  sendTestAlertAction,
  simulatePortalLoginAction,
  toggleAlertChannelAction,
} from "@/modules/extend/actions";

type Bundle = Awaited<
  ReturnType<typeof import("@/modules/extend/actions").extendBundleAction>
>;

const TABS = ["portals", "alerts", "bi", "ai", "native"] as const;

type ProjectOption = { id: string; name: string; code: string };

export function ExtendClient({
  initial,
  role,
  projects,
}: {
  initial: Bundle;
  role: string;
  projects: ProjectOption[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<(typeof TABS)[number]>(() => {
    const t = searchParams.get("tab");
    return (TABS as readonly string[]).includes(t ?? "") ? (t as (typeof TABS)[number]) : "portals";
  });
  const [data, setData] = useState(initial);
  const [alertBody, setAlertBody] = useState("Site alert from EdgeProjects");
  const [pending, start] = useTransition();
  const canEdit = role !== "Viewer";
  const canIntegrations = role === "Admin";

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

      {tab === "portals" ? (
        <Section title="Client & subcontractor portals">
          <p className="text-muted-foreground text-sm">
            Restricted portal accounts see only shared tasks, RFIs, punch, and
            documents for their projects.{" "}
            <a className="underline" href="/portal/client">
              Open client portal
            </a>{" "}
            ·{" "}
            <a className="underline" href="/portal/sub">
              Open sub portal
            </a>
          </p>
          {canEdit ? (
            <form
              className="mt-3 grid max-w-lg gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await invitePortalUserAction(fd);
                  if (res.ok) {
                    refresh({ portals: [res.row, ...data.portals.filter((p) => p.id !== res.row.id)] });
                    setError(null);
                  } else setError(res.error);
                })
              }
            >
              <Input name="email" type="email" required placeholder="invitee@client.tt" />
              <Input name="display_name" required placeholder="Display name" />
              <select name="portal" className="border-input bg-background h-9 border px-2 text-sm">
                <option value="client">Client</option>
                <option value="subcontractor">Subcontractor</option>
              </select>
              <select name="project_id" className="border-input bg-background h-9 border px-2 text-sm" required>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </select>
              <Input name="password" type="password" required minLength={8} placeholder="Temporary password" />
              <Button type="submit" size="sm" disabled={pending}>
                Invite portal user
              </Button>
            </form>
          ) : null}
          <ul className="mt-3 space-y-2 text-sm">
            {data.portals.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center gap-2 border-b py-2"
              >
                <span>
                  {p.display_name} · {p.portal} · {p.email}
                  {p.last_login_at ? ` · last ${p.last_login_at}` : ""}
                </span>
                {canEdit ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const res = await simulatePortalLoginAction(p.id);
                        if (res.ok)
                          refresh({
                            portals: data.portals.map((x) =>
                              x.id === p.id ? res.row : x
                            ),
                          });
                      })
                    }
                  >
                    Simulate login
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "alerts" ? (
        <Section title="WhatsApp / SMS / Teams / Slack">
          <p className="text-muted-foreground text-sm">
            Channel stubs — no external providers wired. Enable and send a local
            test delivery (Admin).
          </p>
          <Input
            className="mb-3 max-w-lg"
            value={alertBody}
            onChange={(e) => setAlertBody(e.target.value)}
            placeholder="Alert body"
          />
          <ul className="space-y-2 text-sm">
            {data.channels.map((c) => (
              <li
                key={c.id}
                className="flex flex-wrap items-center gap-2 border-b py-2"
              >
                <span>
                  {c.channel} → {c.target} · {c.enabled ? "on" : "off"}
                </span>
                {canIntegrations ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const res = await toggleAlertChannelAction(c.id);
                          if (res.ok)
                            refresh({
                              channels: data.channels.map((x) =>
                                x.id === c.id ? res.row : x
                              ),
                            });
                        })
                      }
                    >
                      Toggle
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={pending || !c.enabled}
                      onClick={() =>
                        start(async () => {
                          const res = await sendTestAlertAction(c.id, alertBody);
                          if (res.ok)
                            refresh({
                              deliveries: [res.delivery, ...data.deliveries],
                            });
                        })
                      }
                    >
                      Send test
                    </Button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
          <ul className="text-muted-foreground mt-3 space-y-1 text-xs">
            {data.deliveries.map((d) => (
              <li key={d.id}>
                {d.created_at}: {d.channel} · {d.status} — {d.body}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "bi" ? (
        <Section title="BI connector">
          <p className="text-muted-foreground text-sm">
            Read-only view names for Power BI / Metabase. JSON catalog also at{" "}
            <code className="text-xs">/api/v1/bi/views</code>.
          </p>
          <ul className="mt-3 space-y-2 text-sm">
            {data.biViews.map((v) => (
              <li key={v.id} className="border-b py-2">
                <div className="font-medium">{v.name}</div>
                <div className="text-muted-foreground text-xs">{v.description}</div>
                <code className="text-xs">{v.sql_hint}</code>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "ai" ? (
        <Section title="AI summaries & assistant">
          <label className="mb-3 flex max-w-md items-center gap-2 text-sm">
            <span className="text-muted-foreground shrink-0">Project</span>
            <select
              value={data.projectId}
              onChange={(e) => router.push(`/settings/extend?project=${e.target.value}&tab=${tab}`)}
              className="border-input bg-background h-9 w-full rounded-none border px-2 text-sm"
              aria-label="Project for AI summaries"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code ? `${p.code} · ` : ""}
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          {error ? <p className="text-destructive mb-2 text-sm">{error}</p> : null}
          <p className="text-muted-foreground text-sm">
            Template narratives for weekly / portfolio / risk — PM reviews before
            send (no external LLM in local mode).
          </p>
          {canEdit ? (
            <div className="mb-4 flex flex-wrap gap-2">
              {(["weekly", "portfolio", "risk"] as const).map((kind) => (
                <Button
                  key={kind}
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const res = await generateAiSummaryAction(kind, data.projectId);
                      setError(res.ok ? null : res.error);
                      if (res.ok)
                        refresh({
                          summaries: [res.row, ...data.summaries],
                        });
                    })
                  }
                >
                  Draft {kind}
                </Button>
              ))}
            </div>
          ) : null}
          <ul className="space-y-3 text-sm">
            {data.summaries.map((s) => (
              <li key={s.id} className="border-b pb-3">
                <div className="mb-1 font-medium">
                  {s.kind} · {s.status}
                  {s.reviewed_by ? ` · ${s.reviewed_by}` : ""}
                </div>
                <p className="text-muted-foreground whitespace-pre-wrap text-xs">
                  {s.draft}
                </p>
                {canEdit && s.status === "draft" ? (
                  <Button
                    type="button"
                    size="sm"
                    className="mt-2"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const res = await approveAiSummaryAction(s.id);
                        if (res.ok)
                          refresh({
                            summaries: data.summaries.map((x) =>
                              x.id === s.id ? res.row : x
                            ),
                          });
                      })
                    }
                  >
                    Approve for send
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "native" ? (
        <Section title="Native mobile app">
          <p className="text-sm leading-relaxed">{data.nativeAppNote}</p>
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
