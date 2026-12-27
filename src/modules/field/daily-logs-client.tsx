"use client";

import { useEffect, useMemo, useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { ConflictDialog, isConflictResult } from "@/components/live/conflict-dialog";
import { LineItemMenu } from "@/components/line-item-menu";
import { MentionText } from "@/components/mentions/mention-text";
import { MentionTextarea } from "@/components/mentions/mention-textarea";
import { floatSurfaceClass, densePadClass } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDayMonth } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  createDailyLogAction,
  deleteDailyLogAction,
  fetchDiaryWeatherAction,
} from "@/modules/field/actions";
import { tzDateIso } from "@/lib/schedule/progress";
import type { DailyLog } from "@/modules/field/daily-logs";
import { photosForDiaryDay } from "@/modules/field/photo-day";
import { PhotosClient } from "@/modules/field/photos-client";
import type { SitePhoto } from "@/modules/field/photos";

/** Today on site: the UTC date is already tomorrow after 8 pm. */
const todayIso = () => tzDateIso();

/** An unfinished entry is kept on this phone until it is saved. */
const draftKey = (projectId: string, date: string) => `pm-tu:diary:${projectId}:${date}`;

function readDraft(projectId: string, date: string): string | null {
  try {
    return window.localStorage.getItem(draftKey(projectId, date));
  } catch {
    return null;
  }
}

function writeDraft(projectId: string, date: string, text: string | null) {
  try {
    if (text) window.localStorage.setItem(draftKey(projectId, date), text);
    else window.localStorage.removeItem(draftKey(projectId, date));
  } catch {
    // Private browsing: the entry still saves normally.
  }
}

export function DailyLogsClient({
  projectId,
  initial,
  photos: initialPhotos,
  canEdit,
  siteMode,
}: {
  projectId: string;
  initial: DailyLog[];
  photos: SitePhoto[];
  canEdit: boolean;
  siteMode?: boolean;
}) {
  const [logs, setLogs] = useState(initial);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [photos, setPhotos] = useState(initialPhotos);
  const [date, setDate] = useState(todayIso());
  const [pending, start] = useTransition();
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [weather, setWeather] = useState("Fair");
  const [temp, setTemp] = useState("");
  const [wind, setWind] = useState("");
  const [source, setSource] = useState("manual");
  const [summary, setSummary] = useState("");
  const [workforce, setWorkforce] = useState("");

  useEffect(() => {
    setLogs(initial);
  }, [initial]);
  useEffect(() => {
    setPhotos(initialPhotos);
  }, [initialPhotos]);

  const current = useMemo(
    () => logs.find((l) => l.log_date === date) ?? null,
    [logs, date]
  );
  /** The last diary before this day, to copy from. */
  const previous = useMemo(
    () =>
      logs
        .filter((l) => l.log_date < date)
        .sort((a, b) => b.log_date.localeCompare(a.log_date))[0] ?? null,
    [logs, date]
  );
  // Bring back what was typed here before the page closed.
  useEffect(() => {
    const draft = readDraft(projectId, date);
    if (draft) setSummary(draft);
    // Only when the page opens; loadRow does it for every later date.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const dayPhotos = useMemo(
    () => photosForDiaryDay(photos, current?.id ?? null, date),
    [photos, current?.id, date]
  );

  function loadRow(row: DailyLog | null, nextDate = date) {
    setDate(nextDate);
    setWeather(row?.weather ?? "Fair");
    setTemp(row?.temperature_c != null ? String(row.temperature_c) : "");
    setWind(row?.wind_kmh != null ? String(row.wind_kmh) : "");
    setSource(row?.weather_source ?? "manual");
    setSummary(readDraft(projectId, nextDate) ?? row?.summary ?? "");
    setSaveError(null);
    setWorkforce(row ? String(row.workforce) : "");
  }

  const big = siteMode ? "h-12 text-base" : undefined;

  return (
    <div className={cn("space-y-6", siteMode && "max-w-lg")}>
      <ConflictDialog
        open={conflictOpen}
        onOpenChange={setConflictOpen}
        entityLabel="site diary"
        onReload={() => {
          setLogs(initial);
          const row = initial.find((l) => l.log_date === date) ?? null;
          loadRow(row, date);
        }}
      />
      <p className="text-muted-foreground text-sm">
        One diary for each day: the weather, the work done and who was on site.
      </p>

      <div className={cn(floatSurfaceClass, densePadClass, "grid max-w-xl gap-3")}>
        <label className="grid gap-1 text-sm">
          <span className="font-medium">Date</span>
          <Input
            type="date"
            name="log_date"
            value={date}
            className={cn("rounded-md", big)}
            onChange={(e) => {
              const next = e.target.value;
              const row = logs.find((l) => l.log_date === next) ?? null;
              loadRow(row, next);
            }}
          />
        </label>

        {canEdit ? (
          <form
            className="grid gap-3"
            action={(fd) =>
              start(async () => {
                fd.set("project_id", projectId);
                fd.set("log_date", date);
                fd.set("weather", weather);
                fd.set("temperature_c", temp);
                fd.set("wind_kmh", wind);
                fd.set("weather_source", source);
                fd.set("summary", summary);
                fd.set("workforce", workforce);
                if (current?.updated_at) {
                  fd.set("expected_updated_at", current.updated_at);
                }
                setSaveError(null);
                let res: Awaited<ReturnType<typeof createDailyLogAction>>;
                try {
                  res = await createDailyLogAction(fd);
                } catch {
                  setSaveError(
                    "Not saved. Your notes are kept on this phone; press Save again when the signal is back."
                  );
                  return;
                }
                if (!res.ok) {
                  if (isConflictResult(res)) setConflictOpen(true);
                  else setSaveError(res.error);
                  return;
                }
                writeDraft(projectId, date, null);
                if (res.ok) {
                  setLogs((list) => {
                    const rest = list.filter((l) => l.id !== res.log.id);
                    return [res.log, ...rest].sort((a, b) =>
                      b.log_date.localeCompare(a.log_date)
                    );
                  });
                  loadRow(res.log, res.log.log_date);
                }
              })
            }
          >
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="grid gap-1 text-sm sm:col-span-3">
                <span className="font-medium">Weather</span>
                <Input
                  value={weather}
                  onChange={(e) => {
                    setWeather(e.target.value);
                    setSource("manual");
                  }}
                  placeholder="Weather"
                  className={cn("rounded-md", big)}
                  required
                />
              </label>
              <label className="grid gap-1 text-sm">
                <span className="text-muted-foreground">Temp °C</span>
                <Input
                  value={temp}
                  onChange={(e) => setTemp(e.target.value)}
                  inputMode="decimal"
                  className="rounded-md"
                />
              </label>
              <label className="grid gap-1 text-sm">
                <span className="text-muted-foreground">Wind km/h</span>
                <Input
                  value={wind}
                  onChange={(e) => setWind(e.target.value)}
                  inputMode="decimal"
                  className="rounded-md"
                />
              </label>
              <div className="flex items-end">
                <Button
                  type="button"
                  variant="outline"
                  className={cn("rounded-md", big)}
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      setWeatherError(null);
                      const res = await fetchDiaryWeatherAction(projectId, date);
                      if (!res.ok) {
                        setWeatherError(res.error);
                        return;
                      }
                      setWeather(res.snap.weather);
                      setTemp(
                        res.snap.temperature_c != null
                          ? String(Math.round(res.snap.temperature_c))
                          : ""
                      );
                      setWind(
                        res.snap.wind_kmh != null
                          ? String(Math.round(res.snap.wind_kmh))
                          : ""
                      );
                      setSource(res.snap.source);
                    })
                  }
                >
                  Fetch weather
                </Button>
              </div>
            </div>
            {source === "open-meteo" ? (
              <p className="text-muted-foreground text-xs">
                From Open-Meteo at the saved site pin.
              </p>
            ) : null}
            {weatherError ? (
              <p className="text-destructive text-xs">{weatherError}</p>
            ) : null}

            <MentionTextarea
              name="summary"
              projectId={projectId}
              rows={siteMode ? 4 : 3}
              aria-label="Diary notes"
              placeholder="Work done, delays, visitors. Type @ to mention someone."
              value={summary}
              onValueChange={(text) => {
                setSummary(text);
                writeDraft(projectId, date, text);
              }}
              required
            />
            <label className="grid max-w-40 gap-1 text-sm">
              <span className="font-medium">People on site</span>
              <Input
                value={workforce}
                onChange={(e) => setWorkforce(e.target.value)}
                type="number"
                inputMode="numeric"
                min={0}
                required
                className={cn("rounded-md", big)}
              />
            </label>
            {previous ? (
              <Button
                type="button"
                variant="outline"
                className="w-fit"
                onClick={() => {
                  // Added below what is typed; nothing is replaced.
                  const text = [summary.trim(), previous.summary].filter(Boolean).join("\n");
                  setSummary(text);
                  setWorkforce(String(previous.workforce));
                  writeDraft(projectId, date, text);
                }}
              >
                Copy notes from {formatDayMonth(previous.log_date, false)}
              </Button>
            ) : null}
            {saveError ? (
              <p role="alert" className="text-destructive text-sm">
                {saveError}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" disabled={pending} className={cn("rounded-md", big)}>
                {current ? "Update diary" : "Save diary"}
              </Button>
              {current ? (
                <LineItemMenu
                  label={`Diary ${date}`}
                  testId="diary-row-menu"
                  canDelete={canEdit}
                  onDelete={() => setConfirmDelete(true)}
                />
              ) : null}
            </div>
          </form>
        ) : current ? (
          <div className="space-y-2 text-sm">
            <p className="font-medium">
              {current.weather}
              {current.temperature_c != null ? ` · ${current.temperature_c}°C` : ""}
              {current.wind_kmh != null ? ` · ${current.wind_kmh} km/h` : ""}
            </p>
            <p className="text-muted-foreground">
              <MentionText text={current.summary} />
            </p>
            <p className="text-muted-foreground text-xs">
              People on site: {current.workforce} · {current.created_by}
            </p>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">No diary for this date.</p>
        )}
      </div>

      <section className="space-y-3" data-testid="diary-photos">
        <h2 className="text-sm font-semibold">
          Photos for {formatDayMonth(date)}
          {dayPhotos.length ? ` · ${dayPhotos.length}` : ""}
        </h2>
        <PhotosClient
          key={date}
          projectId={projectId}
          initial={dayPhotos}
          canEdit={canEdit}
          siteMode={siteMode}
          dailyLogId={current?.id ?? null}
          onAdded={(photo) =>
            setPhotos((list) => [photo, ...list.filter((p) => p.id !== photo.id)])
          }
        />
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Recent days</h2>
        <ul className="divide-y rounded-lg border" data-testid="diary-list">
          {logs.length === 0 ? (
            <li className="text-muted-foreground p-4 text-sm">No diary entries yet.</li>
          ) : (
            logs.map((l) => (
              <li key={l.id} id={`log-${l.id}`} className="p-4 text-sm">
                <button
                  type="button"
                  className="font-medium hover:underline"
                  onClick={() => loadRow(l, l.log_date)}
                >
                  {formatDayMonth(l.log_date)} · {l.weather}
                  {l.temperature_c != null ? ` · ${l.temperature_c}°C` : ""}
                </button>
                <p className="text-muted-foreground mt-1">
                  <MentionText text={l.summary} />
                </p>
                <p className="text-muted-foreground text-xs">
                  People on site: {l.workforce} · {l.created_by}
                </p>
              </li>
            ))
          )}
        </ul>
      </section>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this diary day?"
        description="Photos stay in Field photos; they unlink from this day. Related notifications are cleared."
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (!current) return;
          const id = current.id;
          start(async () => {
            const fd = new FormData();
            fd.set("id", id);
            const res = await deleteDailyLogAction(fd);
            if (res.ok) {
              setLogs((list) => list.filter((l) => l.id !== id));
              loadRow(null, date);
              setConfirmDelete(false);
            }
          });
        }}
      />
    </div>
  );
}
