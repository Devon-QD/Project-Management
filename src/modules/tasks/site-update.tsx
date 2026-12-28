"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { addPhotoAction } from "@/modules/field/actions";
import { PhotoPicker, shrinkPhoto } from "@/modules/field/photo-picker";
import { addCommentAction, updateTaskAction } from "@/modules/tasks/actions";
import { FinishText } from "@/modules/tasks/due-badge";
import type { DueInfo } from "@/modules/tasks/overdue";
import {
  HOLD_UPS,
  progressSteps,
  siteUpdateComment,
  type HoldUp,
} from "@/modules/tasks/progress-steps";
import type { Task } from "@/modules/tasks/store";

type Photo = { id: number; file: File; preview: string };

let nextPhoto = 1;

const choice = (on: boolean) =>
  cn(
    "rounded-xl border bg-card font-medium transition-colors disabled:opacity-50",
    on ? "border-primary bg-primary/10 ring-primary ring-1" : "hover:bg-muted"
  );

/**
 * One task, one screen, one thumb (1.56.0): how far along, what is in the
 * way, photos and a note. Sent in steps, and a step that went through is not
 * sent again when the signal drops and "Send update" is pressed once more.
 */
export function SiteUpdate({
  task,
  projectName,
  due,
  end,
  canProgress,
  canComment,
  canPhoto,
}: {
  task: Pick<Task, "id" | "project_id" | "title" | "progress" | "version">;
  projectName: string;
  due: DueInfo;
  end: string | null;
  canProgress: boolean;
  canComment: boolean;
  canPhoto: boolean;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState({ progress: task.progress, version: task.version });
  const [progress, setProgress] = useState(task.progress);
  const [hold, setHold] = useState<HoldUp>("Nothing");
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const photosSent = useRef(0);
  const previews = useRef(new Set<string>());

  useEffect(() => {
    const made = previews.current;
    return () => made.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const dirty = progress !== saved.progress || hold !== "Nothing" || note.trim() !== "" || photos.length > 0;
  useEffect(() => {
    if (!dirty || done) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, done]);

  const back = `/projects/${task.project_id}/tasks?task=${task.id}`;

  async function send() {
    setError(null);
    try {
      if (progress !== saved.progress) {
        setSending("Sending progress…");
        const res = await updateTaskAction({ taskId: task.id, version: saved.version, progress });
        if (!res.ok) {
          // Someone else changed the task: take their copy, keep this answer.
          if ("task" in res && res.task) setSaved({ progress: res.task.progress, version: res.task.version });
          throw new Error(("message" in res && res.message) || "The task changed meanwhile. Press Send update again.");
        }
        setSaved({ progress: res.task.progress, version: res.task.version });
      }
      for (const [i, p] of photos.entries()) {
        setSending(`Sending photo ${i + 1} of ${photos.length}…`);
        const fd = new FormData();
        fd.set("project_id", task.project_id);
        fd.set("caption", task.title);
        fd.set("file", await shrinkPhoto(p.file));
        fd.set("taken_at", new Date(p.file.lastModified || Date.now()).toISOString());
        const res = await addPhotoAction(fd);
        if (!res.ok) throw new Error(res.error);
        photosSent.current += 1;
        setPhotos((list) => list.filter((x) => x.id !== p.id));
      }
      const body = canComment ? siteUpdateComment(hold, note, photosSent.current) : "";
      if (body) {
        setSending("Sending note…");
        const fd = new FormData();
        fd.set("task_id", task.id);
        fd.set("body", body);
        const res = await addCommentAction(fd);
        if (!res.ok) throw new Error("The note was not sent. Press Send update again.");
      }
      setDone(true);
    } catch (e) {
      setError(
        e instanceof Error && !/fetch|network|load failed/i.test(e.message)
          ? e.message
          : "Not sent. Check the signal, then press Send update again."
      );
    } finally {
      setSending(null);
    }
  }

  return (
    <div className="mx-auto flex min-h-dvh max-w-lg flex-col" data-testid="site-update">
      <header className="bg-[var(--sidebar)] text-[var(--sidebar-foreground)] flex h-15 shrink-0 items-center gap-1 px-2">
        <Link href={back} aria-label="Back to the task" className="flex size-11 items-center justify-center rounded-lg">
          <ChevronLeft className="size-6" aria-hidden />
        </Link>
        <h1 className="min-w-0 truncate font-semibold">Update {task.title}</h1>
      </header>

      {done ? (
        <div className="flex flex-1 flex-col items-start justify-center gap-5 px-5" role="status" data-testid="site-update-done">
          <p className="text-xl font-semibold">Update sent</p>
          <p className="text-muted-foreground">
            {task.title} is at {saved.progress}%. The team sees it on the task.
          </p>
          <Button type="button" className="h-13 w-full rounded-xl text-base" onClick={() => router.push(back)}>
            Back to the task
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-1 flex-col gap-7 px-5 py-6">
            <section className="grid gap-3.5" aria-label="Progress">
              <p className="flex items-center justify-between gap-3 text-sm">
                <span className="text-muted-foreground min-w-0 truncate">{projectName}</span>
                <FinishText due={due} end={end} />
              </p>
              <h2 className="text-xl font-semibold tracking-tight">How far along is it?</h2>
              <div className="flex gap-2">
                {progressSteps(saved.progress).map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={progress === n}
                    disabled={!canProgress || sending !== null}
                    onClick={() => setProgress(n)}
                    className={cn("h-13 flex-1 text-base tabular-nums", choice(progress === n))}
                  >
                    {n}%
                  </button>
                ))}
              </div>
              <label className="text-muted-foreground flex items-center gap-3 text-sm">
                <span className="shrink-0">Or exactly</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={progress}
                  disabled={!canProgress || sending !== null}
                  aria-label="Exact progress"
                  onChange={(e) => setProgress(Number(e.target.value))}
                  style={{
                    // Drawn here: the browser's own track stays white in dark mode.
                    backgroundImage: `linear-gradient(to right, var(--primary) ${progress}%, var(--border) ${progress}%)`,
                  }}
                  className="[&::-webkit-slider-thumb]:bg-primary [&::-moz-range-thumb]:bg-primary h-11 min-w-0 flex-1 cursor-pointer appearance-none bg-[length:100%_6px] bg-center bg-no-repeat disabled:cursor-default disabled:opacity-60 [&::-moz-range-thumb]:size-6 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-webkit-slider-thumb]:size-6 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full"
                />
                <span className="text-foreground w-11 text-right font-semibold tabular-nums">{progress}%</span>
              </label>
              <p className="text-muted-foreground text-sm">
                {canProgress ? `It is recorded as ${saved.progress}% now.` : "Only the people on this task can change its progress."}
              </p>
            </section>

            {canComment ? (
              <section className="grid gap-3" aria-label="Hold-ups">
                <h2 className="text-base font-semibold">Is anything holding it up?</h2>
                <div className="flex flex-wrap gap-2">
                  {HOLD_UPS.map((h) => (
                    <button
                      key={h}
                      type="button"
                      aria-pressed={hold === h}
                      disabled={sending !== null}
                      onClick={() => setHold(h)}
                      className={cn("h-11 px-4 text-sm", choice(hold === h))}
                    >
                      {h}
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {canPhoto ? (
              <section className="grid gap-3" aria-label="Photos">
                <h2 className="text-base font-semibold">Photos</h2>
                <PhotoPicker
                  disabled={sending !== null}
                  onPick={(files) =>
                    setPhotos((list) => [
                      ...list,
                      ...files.map((file) => {
                        const preview = URL.createObjectURL(file);
                        previews.current.add(preview);
                        return { id: nextPhoto++, file, preview };
                      }),
                    ])
                  }
                />
                {photos.length ? (
                  <ul className="grid grid-cols-4 gap-2">
                    {photos.map((p) => (
                      <li key={p.id}>
                        <button
                          type="button"
                          aria-label="Remove this photo"
                          disabled={sending !== null}
                          onClick={() => setPhotos((list) => list.filter((x) => x.id !== p.id))}
                          className="relative block w-full"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element -- local preview */}
                          <img src={p.preview} alt="" className="bg-muted aspect-square w-full rounded-lg object-cover" />
                          <span aria-hidden className="absolute top-1 right-1 rounded-full bg-black/60 px-2 text-sm text-white">
                            ×
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </section>
            ) : null}

            {canComment ? (
              <label className="grid gap-2 text-base font-semibold">
                Note
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={note}
                  disabled={sending !== null}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Anything the office should know"
                  className="border-input bg-card rounded-xl border px-3.5 py-3 text-base font-normal"
                />
              </label>
            ) : null}
          </div>
          <div className="bg-card sticky bottom-0 border-t px-5 pt-3.5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            {error ? (
              <p role="alert" className="text-destructive mb-3 text-sm">
                {error}
              </p>
            ) : null}
            <Button
              type="button"
              className="h-13 w-full rounded-xl text-base"
              disabled={!dirty || sending !== null}
              onClick={() => void send()}
              data-testid="site-update-send"
            >
              {sending ?? "Send update"}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
