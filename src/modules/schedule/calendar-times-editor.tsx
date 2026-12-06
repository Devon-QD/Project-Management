"use client";

import { Plus, X } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { usePendingAction } from "@/hooks/use-pending-action";
import { formatIsoDate } from "@/lib/format";
import {
  hoursPerDayFromTimes,
  normalizeWeekTimes,
  parseHm,
  rangesError,
  rangesMinutes,
  splitOvernight,
  startingTimes,
  WEEKDAY_SHORT,
  WORKING_TIMES_PRESETS,
  type TimeRange,
  type WeekTimes,
} from "@/lib/schedule/working-time";
import { cn } from "@/lib/utils";
import { saveCalendarWorkingTimesAction } from "@/modules/schedule/calendar-actions";
import type { ScheduleCalendar } from "@/modules/schedule/import/store";

/** Monday first, as people read a site week. 0 = Sunday. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** A shift as typed: "24:00" shows as 00:00 (a time box can't hold 24:00). */
type Draft = { from: string; to: string };
type DraftException = { date: string; name: string; working: boolean; pieces: Draft[] };

const shown = (r: TimeRange): Draft => ({ from: r.from, to: r.to === "24:00" ? "00:00" : r.to });

/** A typed shift ending at 00:00 runs to midnight. */
const stored = (d: Draft): TimeRange => ({ from: d.from, to: d.to === "00:00" ? "24:00" : d.to });

const filled = (d: Draft) => Boolean(d.from && d.to);

/**
 * The week as it will be saved: blank rows dropped, 00:00 read as
 * midnight, and a shift that ends before it starts (22:00 to 06:00) split
 * at midnight with the rest on the next day.
 */
function toWeek(draft: Draft[][]): WeekTimes {
  const out: WeekTimes = [[], [], [], [], [], [], []];
  draft.forEach((pieces, day) => {
    for (const p of pieces.filter(filled)) {
      const from = parseHm(p.from);
      const to = parseHm(p.to);
      if (from != null && to != null && to > 0 && to < from) {
        for (const part of splitOvernight(day, p.from, p.to)) out[part.day]!.push(part.range);
      } else {
        out[day]!.push(stored(p));
      }
    }
  });
  return out.map((list) => [...list].sort((a, b) => a.from.localeCompare(b.from)));
}

const fmtH = (minutes: number) => `${Math.round((minutes / 60) * 100) / 100} h`;

function Pieces({
  label,
  pieces,
  disabled,
  onChange,
}: {
  /** "Mon" or a date: names each box for screen readers. */
  label: string;
  pieces: Draft[];
  disabled: boolean;
  onChange: (next: Draft[]) => void;
}) {
  const set = (i: number, patch: Partial<Draft>) =>
    onChange(pieces.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {pieces.map((p, i) => (
        <span key={i} className="inline-flex items-center gap-1" data-shift-row>
          <input
            type="time"
            aria-label={`${label} shift ${i + 1} from`}
            className="border-input bg-background h-7 rounded-md border px-1 tabular-nums"
            value={p.from}
            disabled={disabled}
            onChange={(e) => set(i, { from: e.target.value })}
          />
          <span aria-hidden>–</span>
          <input
            type="time"
            aria-label={`${label} shift ${i + 1} to`}
            className="border-input bg-background h-7 rounded-md border px-1 tabular-nums"
            value={p.to}
            disabled={disabled}
            onChange={(e) => set(i, { to: e.target.value })}
          />
          {!disabled ? (
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground p-0.5"
              aria-label={`Remove ${label} shift ${i + 1}`}
              onClick={() => onChange(pieces.filter((_, j) => j !== i))}
            >
              <X className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </span>
      ))}
      {!disabled && pieces.length < 6 ? (
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-0.5 text-[11px] underline-offset-2 hover:underline"
          aria-label={`Add a shift on ${label}`}
          onClick={() => {
            const last = pieces[pieces.length - 1];
            onChange([...pieces, last?.to ? { from: last.to, to: "" } : { from: "08:00", to: "17:00" }]);
          }}
        >
          <Plus className="size-3" aria-hidden />
          Shift
        </button>
      ) : null}
    </div>
  );
}

/**
 * Shift hours for each weekday of a calendar, and hours on its dated
 * exceptions (release H). Presets fill the week; a shift past midnight is
 * split at midnight onto the next day. Saving keeps hours per day in step
 * (the most common working day) and is audited.
 */
export function CalendarTimesEditor({
  calendar,
  editable,
  onSaved,
  onClose,
}: {
  calendar: ScheduleCalendar;
  editable: boolean;
  onSaved: (row: ScheduleCalendar) => void;
  onClose: () => void;
}) {
  const [pending, run] = usePendingAction();
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft[][]>(() => startingTimes(calendar).map((day) => day.map(shown)));
  const [exceptions, setExceptions] = useState<DraftException[]>(() =>
    [...calendar.exceptions]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((e) => ({ date: e.date, name: e.name, working: e.working, pieces: (e.times ?? []).map(shown) }))
  );
  const [newDate, setNewDate] = useState("");
  const [newName, setNewName] = useState("");
  const [newWorking, setNewWorking] = useState(false);

  const week = useMemo(() => toWeek(draft), [draft]);
  const hpd = hoursPerDayFromTimes(week);
  const hadTimes = Boolean(normalizeWeekTimes(calendar.working_times));
  const disabled = !editable || pending;

  const dayError = (d: number) => rangesError(week[d] ?? []);

  function applyPreset(times: WeekTimes) {
    setDraft(times.map((day) => day.map(shown)));
    setError(null);
  }

  function addException() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) {
      setError("Choose the date of the holiday or special working day.");
      return;
    }
    const rest = exceptions.filter((e) => e.date !== newDate);
    setExceptions(
      [...rest, { date: newDate, name: newName.trim() || (newWorking ? "Working day" : "Holiday"), working: newWorking, pieces: [] }].sort(
        (a, b) => a.date.localeCompare(b.date)
      )
    );
    setNewDate("");
    setNewName("");
    setError(null);
  }

  function save(working_times: WeekTimes | null) {
    setError(null);
    if (working_times) {
      for (const d of WEEK_ORDER) {
        const err = rangesError(working_times[d] ?? []);
        if (err) {
          setError(`${LONG[d]}: ${err}`);
          return;
        }
      }
    }
    run(async () => {
      const res = await saveCalendarWorkingTimesAction({
        calendarId: calendar.id,
        working_times,
        exceptions: exceptions.map((e) => ({
          date: e.date,
          name: e.name,
          working: e.working,
          times: e.working ? e.pieces.filter(filled).map(stored) : null,
        })),
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onSaved(res.calendar);
    });
  }

  return (
    <section
      className="bg-muted/20 space-y-3 border p-3 text-xs"
      aria-label={`Working times: ${calendar.name}`}
      data-testid={`calendar-times-${calendar.id}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-sm font-semibold">Working times · {calendar.name}</h4>
        <span className="text-muted-foreground" data-testid="calendar-times-hpd">
          {hpd ? `${hpd} h a day (the most common working day)` : "No working hours yet"}
        </span>
      </div>

      {editable ? (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Presets">
          {WORKING_TIMES_PRESETS.map((p) => (
            <Button
              key={p.key}
              type="button"
              size="xs"
              variant="outline"
              className="rounded-md"
              title={p.hint}
              disabled={disabled}
              onClick={() => applyPreset(p.times)}
            >
              {p.label}
            </Button>
          ))}
        </div>
      ) : null}

      <table className="w-full">
        <tbody>
          {WEEK_ORDER.map((d) => {
            const minutes = rangesMinutes(week[d]);
            const short = Boolean(hpd && minutes > 0 && minutes / 60 < hpd - 1e-9);
            const err = dayError(d);
            return (
              <tr key={d} className="border-t align-top" data-weekday={d}>
                <th scope="row" className="w-10 py-1.5 pr-2 text-left font-medium">
                  {WEEKDAY_SHORT[d]}
                </th>
                <td className="py-1.5 pr-2">
                  <Pieces
                    label={WEEKDAY_SHORT[d]!}
                    pieces={draft[d] ?? []}
                    disabled={disabled}
                    onChange={(next) => setDraft(draft.map((p, i) => (i === d ? next : p)))}
                  />
                  {err ? <p className="text-destructive mt-0.5">{err}</p> : null}
                </td>
                <td
                  className={cn(
                    "w-24 py-1.5 text-right tabular-nums",
                    minutes ? "" : "text-muted-foreground",
                    short && "font-medium text-amber-700 dark:text-amber-300"
                  )}
                  data-testid={`calendar-day-hours-${d}`}
                >
                  {minutes ? fmtH(minutes) : "Day off"}
                  {short ? <span className="block text-[10px] font-normal">short day</span> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-muted-foreground">
        A shift that ends at 00:00 runs to midnight. A shift past midnight, such as 22:00 to 06:00, is split at
        midnight: the hours after it go on the next day.
      </p>

      <div className="space-y-1.5">
        <h5 className="font-semibold">Holidays and special days</h5>
        {exceptions.length ? (
          <ul className="space-y-1" data-testid="calendar-exceptions">
            {exceptions.map((e) => (
              <li key={e.date} className="flex flex-wrap items-center gap-x-3 gap-y-1" data-exception={e.date}>
                <span className="w-28 tabular-nums">{formatIsoDate(e.date)}</span>
                <span className="min-w-24 font-medium">{e.name}</span>
                <select
                  aria-label={`${e.date} is`}
                  className="border-input bg-background h-7 rounded-md border px-1"
                  value={e.working ? "working" : "off"}
                  disabled={disabled}
                  onChange={(ev) =>
                    setExceptions(
                      exceptions.map((x) => (x.date === e.date ? { ...x, working: ev.target.value === "working" } : x))
                    )
                  }
                >
                  <option value="off">Not worked</option>
                  <option value="working">Worked</option>
                </select>
                {e.working ? (
                  <>
                    <Pieces
                      label={e.date}
                      pieces={e.pieces}
                      disabled={disabled}
                      onChange={(next) =>
                        setExceptions(exceptions.map((x) => (x.date === e.date ? { ...x, pieces: next } : x)))
                      }
                    />
                    {!e.pieces.some(filled) ? (
                      <span className="text-muted-foreground">usual hours for the day</span>
                    ) : null}
                  </>
                ) : null}
                {!disabled ? (
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground ml-auto p-0.5"
                    aria-label={`Remove ${e.date}`}
                    onClick={() => setExceptions(exceptions.filter((x) => x.date !== e.date))}
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">None.</p>
        )}
        {editable ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="date"
              aria-label="Date of the holiday or special day"
              className="border-input bg-background h-7 rounded-md border px-1"
              value={newDate}
              disabled={disabled}
              onChange={(e) => setNewDate(e.target.value)}
            />
            <input
              type="text"
              aria-label="Name of the holiday or special day"
              placeholder="Name"
              className="border-input bg-background h-7 w-36 rounded-md border px-1"
              value={newName}
              maxLength={200}
              disabled={disabled}
              onChange={(e) => setNewName(e.target.value)}
            />
            <select
              aria-label="Worked or not"
              className="border-input bg-background h-7 rounded-md border px-1"
              value={newWorking ? "working" : "off"}
              disabled={disabled}
              onChange={(e) => setNewWorking(e.target.value === "working")}
            >
              <option value="off">Not worked</option>
              <option value="working">Worked</option>
            </select>
            <Button type="button" size="xs" variant="outline" className="rounded-md" disabled={disabled} onClick={addException}>
              Add day
            </Button>
          </div>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {editable ? (
          <Button
            type="button"
            size="sm"
            className="rounded-md"
            disabled={disabled}
            data-testid="calendar-times-save"
            onClick={() => save(week)}
          >
            {pending ? "Saving…" : "Save working times"}
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="outline" className="rounded-md" disabled={pending} onClick={onClose}>
          {editable ? "Cancel" : "Close"}
        </Button>
        {editable && hadTimes ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="ml-auto rounded-md"
            disabled={disabled}
            title="Keep the working days and hours per day, without shift hours"
            onClick={() => save(null)}
          >
            Use whole days only
          </Button>
        ) : null}
      </div>
    </section>
  );
}
