"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  addPinAction,
  advancePunchAction,
  answerRfiAction,
  createAutomationAction,
  createChangeOrderAction,
  createInspectionAction,
  createMeetingAction,
  createPunchAction,
  createRfiAction,
  createSubmittalAction,
  decideChangeOrderAction,
  decideSubmittalAction,
  installRecipeAction,
  restoreTrashAction,
  runAutomationAction,
  softDeleteAction,
  toggleAutomationAction,
} from "@/modules/field-control/actions";

type Bundle = Awaited<
  ReturnType<typeof import("@/modules/field-control/actions").fieldControlBundleAction>
>;

const TABS = [
  "rfis",
  "submittals",
  "changes",
  "punch",
  "inspections",
  "meetings",
  "automations",
  "markups",
  "trash",
] as const;

export function FieldControlClient({
  initial,
  initialTab,
  role,
}: {
  projectId: string;
  initial: Bundle;
  initialTab: string;
  role: string;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]>(
    (TABS as readonly string[]).includes(initialTab)
      ? (initialTab as (typeof TABS)[number])
      : "rfis"
  );
  const [data, setData] = useState(initial);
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

      {tab === "rfis" ? (
        <Section title="RFIs">
          {canEdit ? (
            <form
              className="mb-4 grid max-w-lg gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await createRfiAction(fd);
                  if (res.ok) refresh({ rfis: [res.rfi, ...data.rfis] });
                })
              }
            >
              <Input name="subject" placeholder="Subject" required />
              <Input name="question" placeholder="Question" required />
              <Button type="submit" disabled={pending}>
                Create RFI
              </Button>
            </form>
          ) : null}
          <ul className="space-y-3 text-sm">
            {data.rfis.map((r) => (
              <li key={r.id} className="rounded-md border p-3">
                <div className="font-medium">
                  {r.number} · {r.subject} · {r.status}
                </div>
                <p className="text-muted-foreground">{r.question}</p>
                {r.answer ? <p className="mt-1">Answer: {r.answer}</p> : null}
                {canEdit && r.status === "open" ? (
                  <form
                    className="mt-2 flex gap-2"
                    action={(fd) =>
                      start(async () => {
                        const answer = String(fd.get("answer") ?? "");
                        const res = await answerRfiAction(r.id, answer);
                        if (res.ok) {
                          refresh({
                            rfis: data.rfis.map((x) =>
                              x.id === r.id ? res.rfi : x
                            ),
                          });
                        }
                      })
                    }
                  >
                    <Input name="answer" placeholder="Answer" required />
                    <Button type="submit" size="sm" disabled={pending}>
                      Answer
                    </Button>
                  </form>
                ) : null}
                {canEdit ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        await softDeleteAction("rfi", r.id);
                        refresh({ rfis: data.rfis.filter((x) => x.id !== r.id) });
                      })
                    }
                  >
                    Trash
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "submittals" ? (
        <Section title="Submittals">
          {canEdit ? (
            <form
              className="mb-4 grid max-w-lg gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await createSubmittalAction(fd);
                  if (res.ok)
                    refresh({ submittals: [res.row, ...data.submittals] });
                })
              }
            >
              <Input name="title" placeholder="Title" required />
              <Input name="spec_section" placeholder="Spec section (e.g. 03 20 00)" />
              <Button type="submit" disabled={pending}>
                Submit for review
              </Button>
            </form>
          ) : null}
          <ul className="space-y-2 text-sm">
            {data.submittals.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2 border-b py-2">
                <span>
                  {s.number} · {s.title} · §{s.spec_section} · {s.status}
                </span>
                {canEdit &&
                (s.status === "submitted" || s.status === "under_review") ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const res = await decideSubmittalAction(s.id, "approved");
                          if (res.ok)
                            refresh({
                              submittals: data.submittals.map((x) =>
                                x.id === s.id ? res.row : x
                              ),
                            });
                        })
                      }
                    >
                      Approve
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const res = await decideSubmittalAction(
                            s.id,
                            "revise_resubmit"
                          );
                          if (res.ok)
                            refresh({
                              submittals: data.submittals.map((x) =>
                                x.id === s.id ? res.row : x
                              ),
                            });
                        })
                      }
                    >
                      Revise
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const res = await decideSubmittalAction(s.id, "rejected");
                          if (res.ok)
                            refresh({
                              submittals: data.submittals.map((x) =>
                                x.id === s.id ? res.row : x
                              ),
                            });
                        })
                      }
                    >
                      Reject
                    </Button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "changes" ? (
        <Section title="Change orders">
          {canEdit ? (
            <form
              className="mb-4 grid max-w-lg gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await createChangeOrderAction(fd);
                  if (res.ok)
                    refresh({
                      changeOrders: [res.row, ...data.changeOrders],
                    });
                })
              }
            >
              <Input name="title" placeholder="Title" required />
              <div className="flex flex-wrap gap-2">
                <Input
                  name="amount_base"
                  type="number"
                  placeholder="TT$"
                  required
                  className="w-28"
                />
                <Input
                  name="schedule_impact_days"
                  type="number"
                  placeholder="Days"
                  defaultValue={0}
                  className="w-24"
                />
              </div>
              <Button type="submit" disabled={pending}>
                Create CO
              </Button>
            </form>
          ) : null}
          <ul className="space-y-2 text-sm">
            {data.changeOrders.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 border-b py-2">
                <span>
                  {c.number} · {c.title} · {c.amount_base} TT$ · +
                  {c.schedule_impact_days}d · {c.status}
                </span>
                {canEdit && c.status === "pending" ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const res = await decideChangeOrderAction(
                            c.id,
                            "approved"
                          );
                          if (res.ok)
                            refresh({
                              changeOrders: data.changeOrders.map((x) =>
                                x.id === c.id ? res.row : x
                              ),
                            });
                        })
                      }
                    >
                      Approve → budget
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const res = await decideChangeOrderAction(
                            c.id,
                            "rejected"
                          );
                          if (res.ok)
                            refresh({
                              changeOrders: data.changeOrders.map((x) =>
                                x.id === c.id ? res.row : x
                              ),
                            });
                        })
                      }
                    >
                      Reject
                    </Button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "punch" ? (
        <Section title="Punch list">
          {canEdit ? (
            <form
              className="mb-4 flex max-w-lg flex-wrap gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await createPunchAction(fd);
                  if (res.ok) refresh({ punch: [res.row, ...data.punch] });
                })
              }
            >
              <Input name="title" placeholder="Item" required className="flex-1" />
              <Input name="location" placeholder="Location" className="w-32" />
              <Button type="submit" disabled={pending}>
                Add
              </Button>
            </form>
          ) : null}
          <ul className="space-y-2 text-sm">
            {data.punch.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 border-b py-2">
                <span>
                  {p.title} · {p.location} · {p.status}
                </span>
                {canEdit && p.status !== "closed" ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const res = await advancePunchAction(p.id);
                        if (res.ok)
                          refresh({
                            punch: data.punch.map((x) =>
                              x.id === p.id ? res.row : x
                            ),
                          });
                      })
                    }
                  >
                    Advance
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "inspections" ? (
        <Section title="Inspections / QA">
          <p className="text-muted-foreground text-xs">
            Templates: {data.templates.map((t) => t.name).join(" · ")}
          </p>
          {canEdit ? (
            <form
              className="mb-4 grid max-w-lg gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await createInspectionAction(fd);
                  if (res.ok)
                    refresh({
                      inspections: [res.row, ...data.inspections],
                      punch: res.punch
                        ? [res.punch, ...data.punch]
                        : data.punch,
                    });
                })
              }
            >
              <Input name="title" placeholder="Inspection" required />
              <select
                name="template_id"
                className="border-input bg-background h-9 rounded-md border px-2 text-sm"
                defaultValue=""
              >
                <option value="">No template</option>
                {data.templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <select
                name="result"
                className="border-input bg-background h-9 rounded-md border px-2 text-sm"
                defaultValue="pending"
              >
                <option value="pending">Pending</option>
                <option value="pass">Pass</option>
                <option value="fail">Fail → punch</option>
              </select>
              <Button type="submit" disabled={pending}>
                Log
              </Button>
            </form>
          ) : null}
          <ul className="space-y-2 text-sm">
            {data.inspections.map((i) => (
              <li key={i.id} className="border-b py-2">
                {i.title} · {i.result}
                {i.punch_id ? ` · punch ${i.punch_id.slice(0, 8)}` : ""}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "meetings" ? (
        <Section title="Meetings">
          {canEdit ? (
            <form
              className="mb-4 grid max-w-lg gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await createMeetingAction(fd);
                  if (res.ok)
                    refresh({ meetings: [res.row, ...data.meetings] });
                })
              }
            >
              <Input name="title" placeholder="Title" required />
              <Input name="meeting_at" type="datetime-local" />
              <Input name="notes" placeholder="Minutes / notes" />
              <Input name="action_item" placeholder="Action item → task" />
              <Button type="submit" disabled={pending}>
                Schedule & publish
              </Button>
            </form>
          ) : null}
          <ul className="space-y-2 text-sm">
            {data.meetings.map((m) => (
              <li key={m.id} className="border-b py-2">
                {m.title} · {m.meeting_at}
                <div className="text-muted-foreground text-xs">{m.notes}</div>
                {m.action_item ? (
                  <div className="text-xs">
                    Action → task: {m.action_item}
                    {m.action_task_id
                      ? ` (${m.action_task_id.slice(0, 8)})`
                      : ""}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "automations" ? (
        <Section title="Automations">
          <div className="mb-4 space-y-2">
            <h3 className="text-sm font-medium">Recipes</h3>
            <ul className="space-y-1 text-sm">
              {data.recipes.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2">
                  <span>
                    {r.name} · {r.trigger} → {r.action}
                  </span>
                  {canEdit ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const res = await installRecipeAction(r.id);
                          if (res.ok)
                            refresh({
                              automations: [res.row, ...data.automations],
                            });
                        })
                      }
                    >
                      Install
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
          {canEdit ? (
            <form
              className="mb-4 grid max-w-lg gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await createAutomationAction(fd);
                  if (res.ok)
                    refresh({
                      automations: [res.row, ...data.automations],
                    });
                })
              }
            >
              <Input name="name" placeholder="When → Then name" required />
              <Input name="trigger" placeholder="When (trigger)" required />
              <Input name="action" placeholder="Then (action)" required />
              <Button type="submit" disabled={pending}>
                Add custom rule
              </Button>
            </form>
          ) : null}
          <ul className="space-y-2 text-sm">
            {data.automations.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2 border-b py-2">
                <span>
                  {a.name} · {a.trigger} → {a.action} ·{" "}
                  {a.enabled ? "on" : "off"}
                </span>
                {canEdit ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const res = await toggleAutomationAction(a.id);
                          if (res.ok)
                            refresh({
                              automations: data.automations.map((x) =>
                                x.id === a.id ? res.row : x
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
                      disabled={pending || !a.enabled}
                      onClick={() =>
                        start(async () => {
                          const res = await runAutomationAction(a.id);
                          if (res.ok)
                            refresh({ automationRuns: res.runs });
                        })
                      }
                    >
                      Run once
                    </Button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
          <div className="mt-4">
            <h3 className="text-sm font-medium">Run history</h3>
            <ul className="text-muted-foreground mt-1 space-y-1 text-xs">
              {data.automationRuns.length === 0 ? (
                <li>No runs yet.</li>
              ) : (
                data.automationRuns.map((r) => (
                  <li key={r.id}>
                    {r.ran_at}: {r.result}
                  </li>
                ))
              )}
            </ul>
          </div>
        </Section>
      ) : null}

      {tab === "markups" ? (
        <Section title="Drawing markups & pins">
          <div className="bg-muted/30 relative mb-4 h-48 rounded-md border">
            {data.pins.map((p) => (
              <div
                key={p.id}
                className="bg-primary text-primary-foreground absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full"
                style={{ left: `${p.x}%`, top: `${p.y}%` }}
                title={p.note}
              />
            ))}
            <p className="text-muted-foreground absolute inset-0 flex items-center justify-center text-xs">
              Drawing plane (pins %)
            </p>
          </div>
          {canEdit ? (
            <form
              className="grid max-w-lg gap-2"
              action={(fd) =>
                start(async () => {
                  const res = await addPinAction(fd);
                  if (res.ok) refresh({ pins: [res.row, ...data.pins] });
                })
              }
            >
              <Input name="note" placeholder="Pin note" required />
              <div className="flex gap-2">
                <Input name="x" type="number" defaultValue={40} className="w-24" />
                <Input name="y" type="number" defaultValue={40} className="w-24" />
              </div>
              <Button type="submit" disabled={pending}>
                Drop pin
              </Button>
            </form>
          ) : null}
          <ul className="mt-4 space-y-1 text-sm">
            {data.pins.map((p) => (
              <li key={p.id}>
                ({p.x},{p.y}) {p.note}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "trash" ? (
        <Section title="Trash / restore">
          <ul className="space-y-2 text-sm">
            {data.trash.length === 0 ? (
              <li className="text-muted-foreground">Trash empty.</li>
            ) : (
              data.trash.map((t) => (
                <li
                  key={`${t.kind}-${t.id}`}
                  className="flex items-center justify-between border-b py-2"
                >
                  <span>
                    {t.kind} · {t.label}
                  </span>
                  {canEdit ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          await restoreTrashAction(t.kind, t.id);
                          refresh({
                            trash: data.trash.filter(
                              (x) => !(x.id === t.id && x.kind === t.kind)
                            ),
                          });
                        })
                      }
                    >
                      Restore
                    </Button>
                  ) : null}
                </li>
              ))
            )}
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
