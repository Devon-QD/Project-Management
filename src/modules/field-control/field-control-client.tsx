"use client";

import { useEffect, useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { ConflictDialog, isConflictResult } from "@/components/live/conflict-dialog";
import { LineItemMenu } from "@/components/line-item-menu";
import { MentionText } from "@/components/mentions/mention-text";
import { MentionTextarea } from "@/components/mentions/mention-textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { mentionsToPlain } from "@/lib/mentions/tokens";
import {
  addPinAction,
  advancePunchAction,
  answerRfiAction,
  assignRfiAction,
  assignSubmittalAction,
  createAutomationAction,
  createChangeOrderAction,
  createInspectionAction,
  createMeetingAction,
  createPunchAction,
  deletePunchAction,
  createRfiAction,
  createSubmittalAction,
  decideChangeOrderAction,
  decideSubmittalAction,
  fieldControlTabAction,
  type FieldControlBundle,
  installRecipeAction,
  restoreTrashAction,
  runAutomationAction,
  setChangeOrderCostCodeAction,
  softDeleteAction,
  toggleAutomationAction,
  updatePunchFieldsAction,
} from "@/modules/field-control/actions";
import {
  FIELD_CONTROL_TABS,
  type FieldControlTab,
} from "@/modules/field-control/tabs";
import { useMentionDirectory } from "@/components/mentions/mention-directory";
import { roleHasPermission } from "@/lib/permissions/matrix";

const EMPTY_BUNDLE: FieldControlBundle = {
  rfis: [],
  submittals: [],
  changeOrders: [],
  costCodes: [],
  punch: [],
  inspections: [],
  meetings: [],
  automations: [],
  automationRuns: [],
  recipes: [],
  pins: [],
  drawings: [],
  templates: [],
  trash: [],
};

function trashKindToTab(kind: string): FieldControlTab | null {
  const map: Record<string, FieldControlTab> = {
    rfi: "rfis",
    submittal: "submittals",
    change_order: "changes",
    punch: "punch",
    inspection: "inspections",
    meeting: "meetings",
    pin: "markups",
  };
  return map[kind] ?? null;
}

function controlCanEdit(tab: FieldControlTab, role: string): boolean {
  const keys: Record<FieldControlTab, string[]> = {
    rfis: ["rfis.create", "rfis.edit"],
    submittals: ["submittals.create", "submittals.approve"],
    changes: ["change_orders.create", "change_orders.approve"],
    punch: ["punch.create", "punch.edit"],
    inspections: ["field.create", "field.edit"],
    meetings: ["meetings.create", "meetings.edit"],
    automations: ["automations.create", "automations.edit"],
    markups: ["documents.edit", "field.edit"],
    trash: ["projects.edit"],
  };
  return (keys[tab] ?? []).some((k) => roleHasPermission(role, k));
}

export function FieldControlClient({
  projectId,
  initial,
  initialTab,
  role,
  changeOrderNoun = "Change order",
}: {
  projectId: string;
  initial: Partial<FieldControlBundle>;
  initialTab: FieldControlTab;
  role: string;
  changeOrderNoun?: string;
}) {
  const [tab, setTab] = useState<FieldControlTab>(initialTab);
  const [data, setData] = useState<FieldControlBundle>({
    ...EMPTY_BUNDLE,
    ...initial,
  });
  const [loadedTabs, setLoadedTabs] = useState<Set<FieldControlTab>>(
    () => new Set([initialTab])
  );
  const [pending, start] = useTransition();
  const [conflictOpen, setConflictOpen] = useState(false);
  const canEdit = controlCanEdit(tab, role);

  useEffect(() => {
    setData((d) => ({ ...d, ...initial }));
  }, [initial]);

  function refresh(next: Partial<FieldControlBundle>) {
    setData((d) => ({ ...d, ...next }));
  }

  function reloadTab(t: FieldControlTab) {
    start(async () => {
      const slice = await fieldControlTabAction(projectId, t);
      refresh(slice);
    });
  }

  useEffect(() => {
    if (loadedTabs.has(tab)) return;
    let cancelled = false;
    void fieldControlTabAction(projectId, tab).then((slice) => {
      if (cancelled) return;
      refresh(slice);
      setLoadedTabs((prev) => new Set(prev).add(tab));
    });
    return () => {
      cancelled = true;
    };
  }, [tab, projectId, loadedTabs]);

  return (
    <div className="space-y-4">
      <ConflictDialog
        open={conflictOpen}
        onOpenChange={setConflictOpen}
        entityLabel="punch item"
        onReload={() => reloadTab("punch")}
      />
      <nav className="flex flex-wrap gap-2 text-sm">
        {FIELD_CONTROL_TABS.map((t) => (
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
            {t === "changes" ? `${changeOrderNoun.toLowerCase()}s` : t}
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
              <input type="hidden" name="project_id" value={projectId} />
              <Input name="subject" placeholder="Subject" required />
              <MentionTextarea
                name="question"
                projectId={projectId}
                rows={2}
                aria-label="Question"
                placeholder="Question — type @ to mention someone"
                required
              />
              <BicDueFields />
              <Button type="submit" disabled={pending}>
                Create RFI
              </Button>
            </form>
          ) : null}
          <ul className="space-y-3 text-sm">
            {data.rfis.map((r) => (
              <li key={r.id} id={`rfi-${r.id}`} className="rounded-none border p-3">
                <div className="font-medium">
                  {r.number} · {r.subject} · {r.status}
                </div>
                <p className="text-muted-foreground text-xs">
                  Ball in court: {r.ball_in_court_name ?? "Unassigned"}
                  {r.due_date ? ` · due ${r.due_date}` : ""}
                </p>
                <p className="text-muted-foreground">
                  <MentionText text={r.question} />
                </p>
                {r.answer ? (
                  <p className="mt-1">
                    Answer: <MentionText text={r.answer} />
                  </p>
                ) : null}
                {canEdit ? (
                  <form
                    className="mt-2 flex flex-wrap items-end gap-2"
                    action={(fd) =>
                      start(async () => {
                        fd.set("id", r.id);
                        const res = await assignRfiAction(fd);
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
                    <BicDueFields
                      defaultBic={r.ball_in_court_id}
                      defaultDue={r.due_date}
                    />
                    <Button type="submit" size="sm" disabled={pending}>
                      Set due / ball in court
                    </Button>
                  </form>
                ) : null}
                {canEdit && r.status === "open" ? (
                  <form
                    className="mt-2 flex items-start gap-2"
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
                    <MentionTextarea
                      name="answer"
                      projectId={projectId}
                      rows={1}
                      aria-label={`Answer ${r.number}`}
                      placeholder="Answer — type @ to mention"
                      required
                      className="flex-1"
                    />
                    <Button type="submit" size="sm" disabled={pending}>
                      Answer
                    </Button>
                  </form>
                ) : null}
                {canEdit ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    className="mt-2"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        await softDeleteAction("rfi", r.id, projectId);
                        refresh({
                          rfis: data.rfis.filter((x) => x.id !== r.id),
                        });
                        if (loadedTabs.has("trash")) reloadTab("trash");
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
              <input type="hidden" name="project_id" value={projectId} />
              <Input name="title" placeholder="Title" required />
              <Input name="spec_section" placeholder="Spec section (e.g. 03 20 00)" />
              <BicDueFields />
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
                  <span className="text-muted-foreground">
                    {" "}
                    · {s.ball_in_court_name ?? "Unassigned"}
                    {s.due_date ? ` · due ${s.due_date}` : ""}
                  </span>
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
                {canEdit ? (
                  <form
                    className="flex w-full flex-wrap items-end gap-2"
                    action={(fd) =>
                      start(async () => {
                        fd.set("id", s.id);
                        const res = await assignSubmittalAction(fd);
                        if (res.ok) {
                          refresh({
                            submittals: data.submittals.map((x) =>
                              x.id === s.id ? res.row : x
                            ),
                          });
                        }
                      })
                    }
                  >
                    <BicDueFields
                      defaultBic={s.ball_in_court_id}
                      defaultDue={s.due_date}
                    />
                    <Button type="submit" size="sm" disabled={pending}>
                      Set due / ball in court
                    </Button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {tab === "changes" ? (
        <Section title={`${changeOrderNoun}s`}>
          <p className="text-muted-foreground text-xs">
            Approving a coded {changeOrderNoun.toLowerCase()} is the only way to raise revised
            budget. Assign a cost code before Approve.
            {changeOrderNoun === "Variation"
              ? " FIDIC projects also keep a Variations register under Payments."
              : ""}
          </p>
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
              <input type="hidden" name="project_id" value={projectId} />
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
              <Select name="cost_code_id" defaultValue="">
                <option value="">Cost code (revises budget on approval)</option>
                {data.costCodes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.name}
                  </option>
                ))}
              </Select>
              <Select name="linked_rfi_id" defaultValue="">
                <option value="">No linked RFI</option>
                {data.rfis.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.number} · {r.subject}
                  </option>
                ))}
              </Select>
              <Button type="submit" disabled={pending}>
                Create {changeOrderNoun === "Variation" ? "variation" : "CO"}
              </Button>
            </form>
          ) : null}
          <ul className="space-y-2 text-sm">
            {data.changeOrders.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 border-b py-2">
                <span>
                  {c.number} · {c.title} · {c.amount_base} TT$ · +
                  {c.schedule_impact_days}d · {c.status}
                  {" · "}
                  {c.cost_code_id
                    ? (data.costCodes.find((x) => x.id === c.cost_code_id)?.code ??
                      "cost code")
                    : "no cost code"}
                  {c.linked_rfi_id
                    ? ` · RFI ${data.rfis.find((r) => r.id === c.linked_rfi_id)?.number ?? c.linked_rfi_id.slice(0, 8)}`
                    : ""}
                </span>
                {canEdit && c.status === "pending" ? (
                  <>
                    <Select
                      aria-label={`Cost code for ${c.number}`}
                      className="w-44"
                      value={c.cost_code_id ?? ""}
                      onChange={(e) =>
                        start(async () => {
                          const res = await setChangeOrderCostCodeAction(
                            c.id,
                            e.target.value || null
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
                      <option value="">No cost code</option>
                      {data.costCodes.map((cc) => (
                        <option key={cc.id} value={cc.id}>
                          {cc.code} · {cc.name}
                        </option>
                      ))}
                    </Select>
                    <Button
                      type="button"
                      size="sm"
                      disabled={pending || !c.cost_code_id}
                      title={
                        c.cost_code_id
                          ? "Approve and revise the budget line"
                          : "Assign a cost code before approving"
                      }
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
              <input type="hidden" name="project_id" value={projectId} />
              <Input
                name="title"
                placeholder="Item"
                required
                className="flex-1"
                data-testid="punch-title"
              />
              <Input name="location" placeholder="Location" className="w-32" />
              <Button type="submit" disabled={pending}>
                Add
              </Button>
            </form>
          ) : null}
          <PunchList
            projectId={projectId}
            punch={data.punch}
            canEdit={canEdit}
            pending={pending}
            start={start}
            onRefresh={(next) => refresh({ punch: next })}
            onTrashed={() => {
              if (loadedTabs.has("trash")) reloadTab("trash");
            }}
            onAdvance={(id, updatedAt) =>
              start(async () => {
                const res = await advancePunchAction(id, updatedAt);
                if (res.ok)
                  refresh({
                    punch: data.punch.map((x) =>
                      x.id === id ? res.row : x
                    ),
                  });
                else if (isConflictResult(res)) setConflictOpen(true);
              })
            }
            onConflict={() => setConflictOpen(true)}
          />
        </Section>
      ) : null}

      {tab === "inspections" ? (
        <Section title="Inspections / QA">
          <p className="text-muted-foreground text-xs">
            Templates: {data.templates.map((t) => t.name).join(" · ")}
          </p>
          {canEdit ? (
            <InspectionForm
              projectId={projectId}
              templates={data.templates}
              pending={pending}
              onSubmit={(fd, reset) =>
                start(async () => {
                  const res = await createInspectionAction(fd);
                  if (!res.ok) return;
                  reset();
                  refresh({
                    inspections: [res.row, ...data.inspections],
                    punch: res.punch ? [res.punch, ...data.punch] : data.punch,
                  });
                })
              }
            />
          ) : null}
          <ul className="space-y-2 text-sm">
            {data.inspections.map((i) => (
              <li key={i.id} className="border-b py-2">
                {i.title} · {i.result}
                {i.punch_id ? ` · punch ${i.punch_id.slice(0, 8)}` : ""}
                {i.items.length ? (
                  <ul className="text-muted-foreground mt-1 space-y-0.5 pl-4 text-xs">
                    {i.items.map((it, idx) => (
                      <li key={idx}>
                        <span
                          className={
                            it.passed === false
                              ? "text-destructive"
                              : it.passed
                                ? "text-foreground"
                                : undefined
                          }
                        >
                          {it.passed === null ? "N/A" : it.passed ? "Pass" : "Fail"}
                        </span>{" "}
                        · {it.label}
                        {it.note ? ` — ${it.note}` : ""}
                      </li>
                    ))}
                  </ul>
                ) : null}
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
              <input type="hidden" name="project_id" value={projectId} />
              <Input name="title" placeholder="Title" required />
              <Input name="meeting_at" type="datetime-local" />
              <MentionTextarea
                name="notes"
                projectId={projectId}
                rows={3}
                aria-label="Minutes / notes"
                placeholder="Minutes / notes — type @ to mention attendees"
              />
              <Input name="action_item" placeholder="Action item → task" />
              <Button type="submit" disabled={pending}>
                Schedule & publish
              </Button>
            </form>
          ) : null}
          <ul className="space-y-2 text-sm">
            {data.meetings.map((m) => (
              <li key={m.id} id={`meeting-${m.id}`} className="border-b py-2">
                {m.title} · {m.meeting_at}
                <div className="text-muted-foreground text-xs">
                  <MentionText text={m.notes} />
                </div>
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
        <MarkupsPanel
          projectId={projectId}
          pins={data.pins}
          drawings={data.drawings}
          canEdit={canEdit}
          pending={pending}
          onAdd={(row) => refresh({ pins: [row, ...data.pins] })}
          onTrash={(id) =>
            start(async () => {
              await softDeleteAction("pin", id, projectId);
              refresh({ pins: data.pins.filter((p) => p.id !== id) });
              if (loadedTabs.has("trash")) reloadTab("trash");
            })
          }
          start={start}
        />
      ) : null}

      {tab === "trash" ? (
        <Section title="Trash / restore">
          <p className="text-muted-foreground text-xs">
            Soft-deleted RFIs, submittals, COs, punch, inspections, meetings,
            pins, and documents. Restore clears deleted_at.
          </p>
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
                    {t.kind} · <MentionText text={t.label} />
                    <span className="text-muted-foreground ml-2 text-xs">
                      {t.deleted_at}
                    </span>
                  </span>
                  {canEdit ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          await restoreTrashAction(t.kind, t.id);
                          reloadTab("trash");
                          const restored = trashKindToTab(t.kind);
                          if (restored && loadedTabs.has(restored)) {
                            reloadTab(restored);
                          }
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

function PunchList({
  projectId,
  punch,
  canEdit,
  pending,
  start,
  onRefresh,
  onTrashed,
  onAdvance,
  onConflict,
}: {
  projectId: string;
  punch: FieldControlBundle["punch"];
  canEdit: boolean;
  pending: boolean;
  start: (fn: () => Promise<void>) => void;
  onRefresh: (next: FieldControlBundle["punch"]) => void;
  onTrashed: () => void;
  onAdvance: (id: string, updatedAt?: string | null) => void;
  onConflict: () => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [blockReason, setBlockReason] = useState<string | null>(null);
  const confirmRow = punch.find((p) => p.id === confirmId) ?? null;

  return (
    <>
      <ul className="space-y-2 text-sm" data-testid="punch-list">
        {punch.map((p) => {
          const userCreated = Boolean(p.created_by);
          const editing = editingId === p.id;
          return (
            <li
              key={p.id}
              className="flex flex-wrap items-center gap-2 border-b py-2"
              data-testid={`punch-row-${p.id}`}
              data-punch-title={p.title}
            >
              {editing ? (
                <form
                  className="flex max-w-lg flex-wrap items-center gap-2"
                  data-testid="punch-edit-form"
                  action={(fd) =>
                    start(async () => {
                      const res = await updatePunchFieldsAction(fd);
                      if (!res.ok) {
                        if (isConflictResult(res)) onConflict();
                        else setBlockReason(res.error);
                        return;
                      }
                      setEditingId(null);
                      onRefresh(
                        punch.map((x) => (x.id === p.id ? res.row : x))
                      );
                    })
                  }
                >
                  <input type="hidden" name="id" value={p.id} />
                  {p.updated_at ? (
                    <input
                      type="hidden"
                      name="expected_updated_at"
                      value={p.updated_at}
                    />
                  ) : null}
                  <Input
                    name="title"
                    defaultValue={p.title}
                    required
                    className="flex-1"
                    aria-label="Item"
                  />
                  <Input
                    name="location"
                    defaultValue={p.location}
                    className="w-32"
                    aria-label="Location"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    className="rounded-none"
                    disabled={pending}
                  >
                    Save
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="rounded-none"
                    onClick={() => setEditingId(null)}
                  >
                    Cancel
                  </Button>
                </form>
              ) : (
                <span className="flex-1">
                  {p.title} · {p.location} · {p.status}
                </span>
              )}
              {canEdit && p.status !== "closed" && !editing ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={pending}
                  onClick={() => onAdvance(p.id, p.updated_at)}
                >
                  Advance
                </Button>
              ) : null}
              {canEdit && userCreated ? (
                <LineItemMenu
                  label={p.title}
                  testId="punch-row-menu"
                  canEdit
                  onEdit={() => setEditingId(p.id)}
                  canDelete
                  deleteDisabled={pending}
                  onDelete={() => setConfirmId(p.id)}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      <ConfirmDialog
        open={Boolean(confirmRow)}
        onOpenChange={(open) => {
          if (!open) setConfirmId(null);
        }}
        title="Delete punch item?"
        description={
          confirmRow
            ? `“${confirmRow.title}” will be moved to trash.`
            : undefined
        }
        confirmLabel={pending ? "Deleting…" : "Delete"}
        destructive
        loading={pending}
        onConfirm={() => {
          if (!confirmRow) return;
          const id = confirmRow.id;
          start(async () => {
            const res = await deletePunchAction(id, projectId);
            if (!res.ok) {
              setConfirmId(null);
              setBlockReason(res.error);
              return;
            }
            setConfirmId(null);
            onRefresh(punch.filter((x) => x.id !== id));
            onTrashed();
          });
        }}
      />
      <ConfirmDialog
        open={Boolean(blockReason)}
        onOpenChange={(open) => {
          if (!open) setBlockReason(null);
        }}
        title="Can't delete"
        description={blockReason ?? undefined}
        confirmLabel="OK"
        onConfirm={() => setBlockReason(null)}
      />
    </>
  );
}

function BicDueFields({
  defaultBic,
  defaultDue,
}: {
  defaultBic?: string | null;
  defaultDue?: string | null;
}) {
  const { users } = useMentionDirectory();
  return (
    <div className="flex flex-wrap gap-2">
      <select
        name="ball_in_court_id"
        aria-label="Ball in court"
        data-testid="ball-in-court"
        defaultValue={defaultBic ?? ""}
        className="border-input bg-background h-8 min-w-40 rounded-none border px-2 text-sm"
      >
        <option value="">Ball in court</option>
        {users
          .filter((u) => u.active || u.id === defaultBic)
          .map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
      </select>
      <Input
        name="due_date"
        type="date"
        aria-label="Due date"
        data-testid="due-date"
        defaultValue={defaultDue ?? ""}
        className="w-40 rounded-none"
      />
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

function MarkupsPanel({
  projectId,
  pins: allPins,
  drawings,
  canEdit,
  pending,
  onAdd,
  onTrash,
  start,
}: {
  projectId: string;
  pins: FieldControlBundle["pins"];
  drawings: FieldControlBundle["drawings"];
  canEdit: boolean;
  pending: boolean;
  onAdd: (row: FieldControlBundle["pins"][number]) => void;
  onTrash: (id: string) => void;
  start: (fn: () => Promise<void>) => void;
}) {
  const [note, setNote] = useState("Markup note");
  const [pendingXY, setPendingXY] = useState<{ x: number; y: number } | null>(
    null
  );
  const [docId, setDocId] = useState<string>(
    () =>
      drawings.find((d) => d.is_image)?.id ??
      (allPins.some((p) => !p.document_id) ? "" : (drawings[0]?.id ?? ""))
  );
  const drawing = drawings.find((d) => d.id === docId) ?? null;
  const pins = allPins.filter((p) => (p.document_id ?? "") === docId);

  return (
    <Section title="Drawing markups & pins">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor="pin-drawing" className="text-muted-foreground">
          Drawing
        </label>
        <select
          id="pin-drawing"
          value={docId}
          onChange={(e) => {
            setDocId(e.target.value);
            setPendingXY(null);
          }}
          className="border-input bg-background h-9 max-w-sm rounded-none border px-3 text-sm"
        >
          {drawings.map((d) => (
            <option key={d.id} value={d.id}>
              {d.title} · rev {d.revision}
              {d.file_url ? "" : " (no file)"}
            </option>
          ))}
          <option value="">Unlinked pins</option>
        </select>
        {drawing?.file_url ? (
          <a
            href={drawing.file_url}
            target="_blank"
            rel="noreferrer"
            className="text-primary underline-offset-2 hover:underline"
          >
            Open file
          </a>
        ) : null}
      </div>
      <p className="text-muted-foreground text-xs">
        Click the drawing to place a pin.
        {drawing && !drawing.is_image
          ? " This revision is not an image, so pins sit on a blank grid — upload a PNG/JPEG revision to see the sheet."
          : ""}
      </p>
      <div
        className={
          drawing?.is_image
            ? "relative mb-4 block w-full max-w-3xl cursor-crosshair overflow-hidden rounded-none border"
            : "bg-muted/30 relative mb-4 h-56 cursor-crosshair overflow-hidden rounded-none border bg-[linear-gradient(45deg,transparent_48%,#ccc_49%,#ccc_51%,transparent_52%),linear-gradient(-45deg,transparent_48%,#ccc_49%,#ccc_51%,transparent_52%)] bg-[length:24px_24px]"
        }

        role="img"
        aria-label="Drawing plane"
        onClick={(e) => {
          if (!canEdit) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const x = Math.round(((e.clientX - rect.left) / rect.width) * 1000) / 10;
          const y = Math.round(((e.clientY - rect.top) / rect.height) * 1000) / 10;
          setPendingXY({ x, y });
        }}
      >
        {drawing?.is_image && drawing.file_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- auth-gated API image; pins use its box
          <img
            src={drawing.file_url}
            alt={drawing.title}
            draggable={false}
            className="block h-auto w-full select-none"
          />
        ) : null}
        {pins.map((p) => (
          <div
            key={p.id}
            className="bg-primary text-primary-foreground absolute z-10 flex size-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-[10px]"
            style={{ left: `${p.x}%`, top: `${p.y}%` }}
            title={mentionsToPlain(p.note)}
          >
            ●
          </div>
        ))}
        {pendingXY ? (
          <div
            className="border-primary absolute z-20 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-dashed"
            style={{ left: `${pendingXY.x}%`, top: `${pendingXY.y}%` }}
          />
        ) : null}
      </div>
      {canEdit && pendingXY ? (
        <form
          className="mb-4 flex max-w-lg flex-wrap gap-2"
          action={(fd) =>
            start(async () => {
              fd.set("x", String(pendingXY.x));
              fd.set("y", String(pendingXY.y));
              fd.set("project_id", projectId);
              fd.set("document_id", docId);
              const res = await addPinAction(fd);
              if (res.ok) {
                onAdd(res.row);
                setPendingXY(null);
              }
            })
          }
        >
          <input type="hidden" name="project_id" value={projectId} />
          <MentionTextarea
            name="note"
            value={note}
            onValueChange={setNote}
            projectId={projectId}
            rows={1}
            aria-label="Pin note"
            required
            className="min-w-48 flex-1"
          />
          <input type="hidden" name="x" value={pendingXY.x} />
          <input type="hidden" name="y" value={pendingXY.y} />
          <Button type="submit" disabled={pending}>
            Drop at {pendingXY.x}%, {pendingXY.y}%
          </Button>
        </form>
      ) : null}
      <ul className="mt-2 space-y-1 text-sm">
        {pins.map((p) => (
          <li key={p.id} id={`pin-${p.id}`} className="flex items-center gap-2">
            <span>
              ({p.x},{p.y}) <MentionText text={p.note} />
            </span>
            {canEdit ? (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={pending}
                onClick={() => onTrash(p.id)}
              >
                Remove
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}

function InspectionForm({
  projectId,
  templates,
  pending,
  onSubmit,
}: {
  projectId: string;
  templates: FieldControlBundle["templates"];
  pending: boolean;
  onSubmit: (fd: FormData, reset: () => void) => void;
}) {
  const [templateId, setTemplateId] = useState("");
  const [formKey, setFormKey] = useState(0);
  const template = templates.find((t) => t.id === templateId) ?? null;
  return (
    <form
      key={formKey}
      className="mb-4 grid max-w-lg gap-2"
      action={(fd) =>
        onSubmit(fd, () => {
          setTemplateId("");
          setFormKey((k) => k + 1);
        })
      }
    >
      <input type="hidden" name="project_id" value={projectId} />
      <Input name="title" placeholder="Inspection" required />
      <Select
        name="template_id"
        value={templateId}
        onChange={(e) => setTemplateId(e.target.value)}
        aria-label="Checklist template"
      >
        <option value="">No template</option>
        {templates.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </Select>
      {template ? (
        <fieldset className="grid gap-2 rounded-none border p-3">
          <legend className="px-1 text-xs font-medium">Checklist</legend>
          {template.items.map((label, idx) => (
            <div key={label} className="grid gap-1">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span className="min-w-40 flex-1">{label}</span>
                {(["pass", "fail", "na"] as const).map((v) => (
                  <label key={v} className="flex items-center gap-1 text-xs">
                    <input type="radio" name={`item_${idx}`} value={v} defaultChecked={v === "na"} />
                    {v === "pass" ? "Pass" : v === "fail" ? "Fail" : "N/A"}
                  </label>
                ))}
              </div>
              <Input name={`item_note_${idx}`} placeholder="Note (optional)" maxLength={500} className="h-8 text-xs" />
            </div>
          ))}
          <p className="text-muted-foreground text-xs">
            Any failed item fails the inspection and opens a punch item.
          </p>
        </fieldset>
      ) : null}
      <Select name="result" defaultValue="pending" aria-label="Result">
        <option value="pending">{template ? "From checklist" : "Pending"}</option>
        <option value="pass">Pass</option>
        <option value="fail">Fail → punch</option>
      </Select>
      <Button type="submit" disabled={pending}>
        Log
      </Button>
    </form>
  );
}
