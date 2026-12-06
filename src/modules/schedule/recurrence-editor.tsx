"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { NotebookPen, Repeat } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePendingAction } from "@/hooks/use-pending-action";
import {
  formatRecurrenceDate,
  looksLikeMeeting,
  samePattern,
  type MonthNth,
  type RecurrencePattern,
} from "@/lib/schedule/recurrence";
import { cn } from "@/lib/utils";
import { useNotesDock } from "@/modules/notes/notes-dock-context";
import {
  createRecurringTaskAction,
  getRecurrenceEditorAction,
  occurrenceNoteAction,
  previewRecurrenceAction,
  updateRecurrenceAction,
  type RecurrenceSaveResult,
} from "@/modules/schedule/recurrence-actions";
import {
  defaultPattern,
  RECURRENCE_TITLE_MAX,
  type RecurrenceEditorData,
  type RecurrencePreview,
  type RecurrenceView,
} from "@/modules/schedule/recurrence-model";
import type { Task } from "@/modules/tasks/store";

export type RecurrenceSaved = Extract<RecurrenceSaveResult, { ok: true }>;

type ResourceOption = RecurrenceEditorData["resources"][number];

/** Monday first, as the weeks run. */
const WEEK = [
  { day: 1, short: "Mon", long: "Monday" },
  { day: 2, short: "Tue", long: "Tuesday" },
  { day: 3, short: "Wed", long: "Wednesday" },
  { day: 4, short: "Thu", long: "Thursday" },
  { day: 5, short: "Fri", long: "Friday" },
  { day: 6, short: "Sat", long: "Saturday" },
  { day: 0, short: "Sun", long: "Sunday" },
];
const NTHS: { value: MonthNth; label: string }[] = [
  { value: 1, label: "1st" },
  { value: 2, label: "2nd" },
  { value: 3, label: "3rd" },
  { value: 4, label: "4th" },
  { value: 5, label: "5th" },
  { value: -1, label: "last" },
];
const UNIT: Record<RecurrencePattern["frequency"], [string, string]> = {
  daily: ["day", "days"],
  weekly: ["week", "weeks"],
  monthly: ["month", "months"],
};
const PREVIEW_DELAY_MS = 250;

const fieldClass = "grid gap-1 text-xs";
const labelClass = "text-muted-foreground font-semibold uppercase";
const selectClass = "border-input bg-background h-8 rounded-md border px-2 text-sm";

function int(v: string, fallback: number) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * The recurrence pattern form with a live preview of what saving does:
 * the occurrences a new series makes, or for a change "Adds 3, removes 2,
 * keeps 6 (started)", with every holiday move explained. Used by "New
 * recurring task" on the schedule and by the summary task's drawer.
 */
export function RecurrenceEditor({
  projectId,
  recurrence,
  parentId = null,
  resources,
  today,
  calendarName,
  compact = false,
  onSaved,
  onCancel,
}: {
  projectId: string;
  /** Null: a new series. */
  recurrence: RecurrenceView | null;
  parentId?: string | null;
  resources: ResourceOption[];
  today: string;
  calendarName: string | null;
  /** One column (the task drawer). */
  compact?: boolean;
  onSaved: (res: RecurrenceSaved) => void;
  onCancel: () => void;
}) {
  const initial = recurrence?.pattern ?? defaultPattern(today);
  const [title, setTitle] = useState(recurrence?.title ?? "");
  const [frequency, setFrequency] = useState(initial.frequency);
  const [interval, setInterval_] = useState(String(initial.interval));
  const [workdaysOnly, setWorkdaysOnly] = useState(Boolean(initial.workdaysOnly));
  const [weekdays, setWeekdays] = useState<number[]>(
    initial.weekdays?.length ? initial.weekdays : [new Date(`${initial.start}T12:00:00Z`).getUTCDay() || 1]
  );
  const [monthlyMode, setMonthlyMode] = useState<"day" | "nth">(initial.monthly?.mode ?? "day");
  const [monthDay, setMonthDay] = useState(
    String(initial.monthly?.mode === "day" ? initial.monthly.day : Number(initial.start.slice(8, 10)))
  );
  const [monthNth, setMonthNth] = useState<MonthNth>(initial.monthly?.mode === "nth" ? initial.monthly.nth : 1);
  const [monthWeekday, setMonthWeekday] = useState(
    initial.monthly?.mode === "nth" ? initial.monthly.weekday : new Date(`${initial.start}T12:00:00Z`).getUTCDay()
  );
  const [start, setStart] = useState(initial.start);
  const [endKind, setEndKind] = useState(initial.end.kind);
  const [count, setCount] = useState(String(initial.end.kind === "count" ? initial.end.count : 10));
  const [until, setUntil] = useState(initial.end.kind === "until" ? initial.end.date : "");
  const [duration, setDuration] = useState(String(initial.durationDays));
  const [nonWorking, setNonWorking] = useState(initial.nonWorking);
  const [resourceIds, setResourceIds] = useState<string[]>(recurrence?.resourceIds ?? []);
  const [preview, setPreview] = useState<RecurrencePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSave] = usePendingAction();
  const seq = useRef(0);

  const pattern = useMemo<RecurrencePattern>(() => {
    const p: RecurrencePattern = {
      frequency,
      interval: int(interval, 1),
      start,
      end: endKind === "until" ? { kind: "until", date: until } : { kind: "count", count: int(count, 1) },
      durationDays: int(duration, 1),
      nonWorking,
    };
    if (frequency === "daily" && workdaysOnly) p.workdaysOnly = true;
    if (frequency === "weekly") p.weekdays = [...weekdays].sort((a, b) => a - b);
    if (frequency === "monthly") {
      p.monthly =
        monthlyMode === "nth"
          ? { mode: "nth", nth: monthNth, weekday: monthWeekday }
          : { mode: "day", day: int(monthDay, 1) };
    }
    return p;
  }, [frequency, interval, start, endKind, until, count, duration, nonWorking, workdaysOnly, weekdays, monthlyMode, monthNth, monthWeekday, monthDay]);
  const patternKey = JSON.stringify(pattern);

  useEffect(() => {
    const mine = ++seq.current;
    setPreviewing(true);
    const timer = window.setTimeout(() => {
      void previewRecurrenceAction({
        projectId,
        recurrenceId: recurrence?.id ?? null,
        title: title.trim() || undefined,
        pattern: JSON.parse(patternKey) as RecurrencePattern,
      })
        .then((res) => {
          if (mine !== seq.current) return;
          if (res.ok) {
            setPreview(res.preview);
            setPreviewError(null);
          } else {
            setPreview(null);
            setPreviewError(res.error);
          }
        })
        .catch(() => {
          if (mine === seq.current) setPreviewError("Could not work out the occurrences. Check your connection.");
        })
        .finally(() => {
          if (mine === seq.current) setPreviewing(false);
        });
    }, PREVIEW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [projectId, recurrence?.id, patternKey, title]);

  const creating = !recurrence;
  const unit = UNIT[frequency][int(interval, 1) === 1 ? 0 : 1];
  const nothingToDo =
    !creating &&
    preview != null &&
    preview.counts.adds === 0 &&
    preview.counts.removes === 0 &&
    title.trim() === recurrence.title &&
    JSON.stringify([...resourceIds].sort()) === JSON.stringify([...recurrence.resourceIds].sort()) &&
    samePattern(pattern, recurrence.pattern);
  const canSave =
    !saving && !previewing && preview != null && !previewError && (creating ? title.trim().length > 0 : !nothingToDo);

  function save() {
    if (!preview) return;
    setError(null);
    startSave(async () => {
      const res = creating
        ? await createRecurringTaskAction({
            projectId,
            title: title.trim(),
            parentId,
            pattern,
            resourceIds,
          })
        : await updateRecurrenceAction({
            recurrenceId: recurrence.id,
            version: recurrence.version,
            title: title.trim() || undefined,
            pattern,
            resourceIds,
            expected: preview.counts,
          });
      if (!res.ok) {
        setError(res.error);
        if (res.preview) setPreview(res.preview);
        return;
      }
      onSaved(res);
    });
  }

  const form = (
    <div className="grid gap-3" data-testid="recurrence-form">
      <label className={fieldClass}>
        <span className={labelClass}>Name</span>
        <Input
          aria-label="Recurring task name"
          className="h-8 rounded-md"
          value={title}
          maxLength={RECURRENCE_TITLE_MAX}
          placeholder="Site meeting"
          onChange={(e) => setTitle(e.target.value)}
        />
        <span className="text-muted-foreground font-normal normal-case">
          Occurrences are numbered: “{title.trim() || "Site meeting"} 1”, “… 2”.
        </span>
      </label>

      <div className={fieldClass}>
        <span className={labelClass}>Repeats</span>
        <div role="group" aria-label="Repeats" className="flex w-fit border">
          {(["daily", "weekly", "monthly"] as const).map((f) => (
            <button
              key={f}
              type="button"
              data-testid={`recurrence-frequency-${f}`}
              aria-pressed={frequency === f}
              className={cn(
                "px-3 py-1 text-sm capitalize",
                frequency === f ? "bg-primary text-primary-foreground" : "hover:bg-muted"
              )}
              onClick={() => setFrequency(f)}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <label className={fieldClass}>
          <span className={labelClass}>Every</span>
          <span className="flex items-center gap-2 text-sm">
            <Input
              type="number"
              aria-label="Repeat every"
              className="h-8 w-20 rounded-md"
              min={1}
              max={99}
              value={interval}
              onChange={(e) => setInterval_(e.target.value)}
            />
            {frequency === "daily" && workdaysOnly ? `working ${unit}` : unit}
          </span>
        </label>
        {frequency === "daily" ? (
          <label className="flex h-8 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={workdaysOnly}
              onChange={(e) => setWorkdaysOnly(e.target.checked)}
            />
            Working days only
          </label>
        ) : null}
      </div>

      {frequency === "weekly" ? (
        <div className={fieldClass}>
          <span className={labelClass}>On</span>
          <div role="group" aria-label="Weekdays" className="flex flex-wrap gap-1">
            {WEEK.map((d) => {
              const on = weekdays.includes(d.day);
              return (
                <button
                  key={d.day}
                  type="button"
                  aria-label={d.long}
                  aria-pressed={on}
                  data-testid={`recurrence-day-${d.day}`}
                  className={cn(
                    "h-8 w-11 rounded-md border text-sm",
                    on ? "bg-primary text-primary-foreground border-primary" : "hover:bg-muted"
                  )}
                  onClick={() =>
                    setWeekdays((cur) => (on ? cur.filter((x) => x !== d.day) : [...cur, d.day]))
                  }
                >
                  {d.short}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {frequency === "monthly" ? (
        <div className={fieldClass}>
          <span className={labelClass}>On</span>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <select
              aria-label="Monthly on"
              className={selectClass}
              value={monthlyMode}
              onChange={(e) => setMonthlyMode(e.target.value === "nth" ? "nth" : "day")}
            >
              <option value="day">Day</option>
              <option value="nth">The</option>
            </select>
            {monthlyMode === "day" ? (
              <Input
                type="number"
                aria-label="Day of the month"
                className="h-8 w-20 rounded-md"
                min={1}
                max={31}
                value={monthDay}
                onChange={(e) => setMonthDay(e.target.value)}
              />
            ) : (
              <>
                <select
                  aria-label="Which week"
                  className={selectClass}
                  value={String(monthNth)}
                  onChange={(e) => setMonthNth(Number(e.target.value) as MonthNth)}
                >
                  {NTHS.map((n) => (
                    <option key={n.value} value={n.value}>
                      {n.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Weekday"
                  className={selectClass}
                  value={String(monthWeekday)}
                  onChange={(e) => setMonthWeekday(Number(e.target.value))}
                >
                  {WEEK.map((d) => (
                    <option key={d.day} value={d.day}>
                      {d.long}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>
          {monthlyMode === "day" && int(monthDay, 1) > 28 ? (
            <span className="text-muted-foreground font-normal normal-case">
              Shorter months use their last day.
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <label className={fieldClass}>
          <span className={labelClass}>Starts</span>
          <Input
            type="date"
            aria-label="First date"
            className="h-8 rounded-md"
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </label>
        <label className={fieldClass}>
          <span className={labelClass}>Each lasts</span>
          <span className="flex items-center gap-2 text-sm">
            <Input
              type="number"
              aria-label="Working days each"
              className="h-8 w-20 rounded-md"
              min={1}
              max={60}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
            />
            working {int(duration, 1) === 1 ? "day" : "days"}
          </span>
        </label>
      </div>

      <div className={fieldClass}>
        <span className={labelClass}>Ends</span>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <select
            aria-label="Ends"
            className={selectClass}
            value={endKind}
            onChange={(e) => setEndKind(e.target.value === "until" ? "until" : "count")}
          >
            <option value="count">After</option>
            <option value="until">By</option>
          </select>
          {endKind === "count" ? (
            <>
              <Input
                type="number"
                aria-label="Occurrences"
                className="h-8 w-20 rounded-md"
                min={1}
                max={500}
                value={count}
                onChange={(e) => setCount(e.target.value)}
              />
              occurrences
            </>
          ) : (
            <Input
              type="date"
              aria-label="End date"
              className="h-8 w-40 rounded-md"
              value={until}
              onChange={(e) => setUntil(e.target.value)}
            />
          )}
        </div>
      </div>

      <label className={fieldClass}>
        <span className={labelClass}>On a holiday or weekend</span>
        <select
          aria-label="On a non-working day"
          className={selectClass}
          value={nonWorking}
          onChange={(e) => setNonWorking(e.target.value === "skip" ? "skip" : "next")}
        >
          <option value="next">Move to the next working day</option>
          <option value="skip">Skip that occurrence</option>
        </select>
        <span className="text-muted-foreground font-normal normal-case">
          Dates follow the {calendarName ? `“${calendarName}”` : "project"} calendar.
        </span>
      </label>

      {resources.length ? (
        <fieldset className={fieldClass}>
          <legend className={cn(labelClass, "mb-1")}>Resources on each occurrence</legend>
          <div className="grid max-h-32 gap-1 overflow-y-auto pr-1">
            {resources.map((r) => (
              <label key={r.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={resourceIds.includes(r.id)}
                  onChange={(e) =>
                    setResourceIds((cur) =>
                      e.target.checked ? [...cur, r.id] : cur.filter((x) => x !== r.id)
                    )
                  }
                />
                <span className="truncate">{r.name}</span>
                {r.type !== "work" ? (
                  <span className="text-muted-foreground text-xs">{r.type}</span>
                ) : null}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
    </div>
  );

  const previewPane = (
    <div
      role="status"
      aria-live="polite"
      data-testid="recurrence-preview"
      data-pending={previewing ? "true" : "false"}
      className="bg-muted/40 grid content-start gap-2 rounded-md border p-3 text-sm"
    >
      {previewError ? (
        <p className="text-destructive" data-testid="recurrence-preview-error">
          {previewError}
        </p>
      ) : preview ? (
        <PreviewBody preview={preview} creating={creating} />
      ) : (
        <p className="text-muted-foreground">Working out the occurrences…</p>
      )}
    </div>
  );

  return (
    <div className="grid gap-3" data-testid="recurrence-editor">
      <div className={cn("grid gap-4", !compact && "md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]")}>
        {form}
        {previewPane}
      </div>
      {error ? (
        <p role="alert" className="text-destructive text-sm" data-testid="recurrence-error">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          className="rounded-md"
          data-testid="recurrence-save"
          disabled={!canSave}
          onClick={save}
        >
          {saving ? "Saving…" : creating ? "Create recurring task" : "Apply change"}
        </Button>
        <Button type="button" size="sm" variant="outline" className="rounded-md" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function occurrenceState(o: { status: string; progress: number }): "done" | "started" | "cancelled" | null {
  if (o.status === "done" || o.progress >= 100) return "done";
  if (o.status === "cancelled" || o.status === "na") return "cancelled";
  if (o.progress > 0 || o.status === "in_progress") return "started";
  return null;
}

function PreviewBody({ preview, creating }: { preview: RecurrencePreview; creating: boolean }) {
  const span = preview.span;
  return (
    <>
      <p className="font-semibold" data-testid="recurrence-preview-summary">
        {creating
          ? `Makes ${preview.counts.adds} occurrence${preview.counts.adds === 1 ? "" : "s"}`
          : preview.summary}
      </p>
      <p className="text-muted-foreground text-xs">
        {preview.pattern}
        {span ? ` · ${formatRecurrenceDate(span.start)} – ${formatRecurrenceDate(span.finish)}` : ""}
      </p>
      {preview.truncated ? (
        <p className="text-status-delayed text-xs">Stops at 500 occurrences. Shorten the series to see its end.</p>
      ) : null}
      <PreviewList testId="recurrence-moves" title="Holiday moves" items={preview.moves} open />
      <PreviewList testId="recurrence-skipped" title="Skipped" items={preview.skipped} open />
      {creating ? null : (
        <PreviewList
          testId="recurrence-keeps"
          title="Kept as they are"
          count={preview.counts.keeps}
          items={preview.keeps.map(
            (k) => `${k.title}${k.start ? ` · ${formatRecurrenceDate(k.start, { year: false })}` : ""} · ${k.reason}`
          )}
          open
        />
      )}
      <PreviewList
        testId="recurrence-adds"
        title={creating ? "Occurrences" : "Adds"}
        count={preview.counts.adds}
        items={preview.adds.map(
          (a) => `${a.title} · ${a.start ? formatRecurrenceDate(a.start) : "—"}${a.note ? ` · ${a.note}` : ""}`
        )}
        open={!creating || preview.counts.adds <= 12}
      />
      {creating ? null : (
        <PreviewList
          testId="recurrence-removes"
          title="Removes"
          count={preview.counts.removes}
          items={preview.removes.map((r) => `${r.title}${r.start ? ` · ${formatRecurrenceDate(r.start)}` : ""}`)}
          open
        />
      )}
      {!creating && preview.unchanged ? (
        <p className="text-muted-foreground text-xs">
          {preview.unchanged} future occurrence{preview.unchanged === 1 ? " stays" : "s stay"} on {preview.unchanged === 1 ? "its" : "their"} date.
        </p>
      ) : null}
    </>
  );
}

function PreviewList({
  title,
  items,
  count,
  open = false,
  testId,
}: {
  title: string;
  items: string[];
  count?: number;
  open?: boolean;
  testId: string;
}) {
  const n = count ?? items.length;
  if (!n) return null;
  return (
    <details open={open} data-testid={testId} className="text-xs">
      <summary className="cursor-pointer font-semibold">
        {title} ({n})
      </summary>
      <ul className="mt-1 grid max-h-40 gap-0.5 overflow-y-auto pl-4">
        {items.map((t, i) => (
          <li key={i} className="list-disc">
            {t}
          </li>
        ))}
        {n > items.length ? <li className="text-muted-foreground">and {n - items.length} more</li> : null}
      </ul>
    </details>
  );
}

/**
 * The task drawer's "Recurring" section. On the summary: the pattern, its
 * occurrences and "Edit pattern". On an occurrence: which series it is in,
 * a way to open the series, and (for meetings and walks) its meeting notes.
 */
export function RecurrenceSection({
  task,
  onSeriesChanged,
  onOpenTask,
  onNotesOpened,
}: {
  task: Task;
  onSeriesChanged: (res: RecurrenceSaved) => void;
  onOpenTask?: (taskId: string) => void;
  /** The notes pane opened: the drawer closes so the pane is in view. */
  onNotesOpened?: () => void;
}) {
  const [data, setData] = useState<RecurrenceEditorData | null>(null);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [loading, startLoad] = usePendingAction();
  const [opening, startOpen] = usePendingAction();
  const dock = useNotesDock();

  useEffect(() => {
    startLoad(async () => {
      setData(await getRecurrenceEditorAction(task.id));
    });
  }, [task.id, task.version, startLoad]);

  const rec = data?.recurrence ?? null;
  const isSummary = task.occurrence_index == null;
  const meeting = !isSummary && looksLikeMeeting(rec?.title ?? task.title);

  function openNote() {
    setNote(null);
    startOpen(async () => {
      const res = await occurrenceNoteAction(task.id);
      if (!res.ok) {
        setNote(res.error);
        return;
      }
      if (dock?.available) {
        dock.openNotes(res.noteId);
        onNotesOpened?.();
      } else window.location.assign(`/projects/${task.project_id}/tasks?note=${res.noteId}`);
      if (res.created) setNote("Meeting notes started for this occurrence.");
    });
  }

  return (
    <section id="task-recurrence" className="space-y-2" data-testid="task-recurrence" data-task-id={task.id}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          <Repeat aria-hidden className="size-3.5" />
          Recurring
        </h3>
        {isSummary && rec && data?.canEdit && !editing ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 rounded-md text-xs"
            data-testid="recurrence-edit"
            onClick={() => setEditing(true)}
          >
            Edit pattern
          </Button>
        ) : null}
      </div>
      {!data ? (
        <p className="text-muted-foreground text-sm">{loading ? "Loading…" : "No series found."}</p>
      ) : !rec ? (
        <p className="text-muted-foreground text-sm">This task’s series is gone.</p>
      ) : editing ? (
        <RecurrenceEditor
          projectId={task.project_id}
          recurrence={rec}
          resources={data.resources}
          today={data.today}
          calendarName={data.calendarName}
          compact
          onCancel={() => setEditing(false)}
          onSaved={(res) => {
            setEditing(false);
            onSeriesChanged(res);
            startLoad(async () => setData(await getRecurrenceEditorAction(task.id)));
          }}
        />
      ) : isSummary ? (
        <div className="grid gap-1 text-sm">
          <p data-testid="recurrence-pattern">{rec.patternText}</p>
          <p className="text-muted-foreground text-xs">
            {rec.occurrences.length} occurrence{rec.occurrences.length === 1 ? "" : "s"} ·{" "}
            {rec.occurrences.filter((o) => occurrenceState(o) === "done").length} done ·{" "}
            {rec.occurrences.filter((o) => occurrenceState(o) === "started").length} started
          </p>
          <ol className="grid max-h-48 gap-0.5 overflow-y-auto text-xs" data-testid="recurrence-occurrences">
            {rec.occurrences.map((o) => {
              const state = occurrenceState(o);
              const label = (
                <>
                  <span className="tabular-nums">{o.index ?? "–"}.</span>{" "}
                  {o.start ? formatRecurrenceDate(o.start) : "No date"}
                  {state ? <span className="text-muted-foreground"> · {state}</span> : null}
                </>
              );
              return (
                <li key={o.id} data-testid={`recurrence-occurrence-${o.index ?? "x"}`} data-state={state ?? "open"}>
                  {onOpenTask ? (
                    <button type="button" className="text-left hover:underline" onClick={() => onOpenTask(o.id)}>
                      {label}
                    </button>
                  ) : (
                    <a className="hover:underline" href={`/projects/${task.project_id}/tasks?task=${o.id}`}>
                      {label}
                    </a>
                  )}
                </li>
              );
            })}
          </ol>
          <p className="text-muted-foreground text-xs">
            Changing the pattern only moves future occurrences nobody has started. Started and finished ones, their
            comments and actuals stay as they are.
          </p>
        </div>
      ) : (
        <div className="grid gap-2 text-sm">
          <p>
            Occurrence {data.occurrenceIndex ?? "?"} of{" "}
            {onOpenTask ? (
              <button
                type="button"
                className="font-semibold hover:underline"
                data-testid="recurrence-open-series"
                onClick={() => onOpenTask(rec.summaryTaskId)}
              >
                {rec.title}
              </button>
            ) : (
              <a
                className="font-semibold hover:underline"
                href={`/projects/${task.project_id}/tasks?task=${rec.summaryTaskId}`}
              >
                {rec.title}
              </a>
            )}
          </p>
          <p className="text-muted-foreground text-xs">{rec.patternText}</p>
          {meeting ? (
            <div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-md"
                data-testid="recurrence-meeting-notes"
                disabled={opening}
                onClick={openNote}
              >
                <NotebookPen aria-hidden className="size-4" />
                {opening ? "Opening…" : "Meeting notes"}
              </Button>
            </div>
          ) : null}
          {note ? (
            <p role="status" className="text-muted-foreground text-xs">
              {note}
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}
