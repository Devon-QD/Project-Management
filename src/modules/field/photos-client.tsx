"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { addPhotoAction } from "@/modules/field/actions";
import { PhotoPicker, shrinkPhoto } from "@/modules/field/photo-picker";
import type { SitePhoto } from "@/modules/field/photos";

type Waiting = {
  id: number;
  file: File;
  preview: string;
  caption: string;
  state: "ready" | "sending" | "failed";
  error?: string;
};

let nextId = 1;

export function PhotosClient({
  projectId,
  initial,
  canEdit,
  siteMode,
  dailyLogId,
  onAdded,
}: {
  projectId: string;
  initial: SitePhoto[];
  canEdit: boolean;
  siteMode?: boolean;
  dailyLogId?: string | null;
  onAdded?: (photo: SitePhoto) => void;
}) {
  const [photos, setPhotos] = useState(initial);
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [busy, setBusy] = useState(false);
  const [geo, setGeo] = useState<{ lat: number; lng: number } | null>(null);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const previews = useRef(new Set<string>());

  useEffect(() => {
    const made = previews.current;
    return () => made.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  // Closing the page now would lose photos that have not gone up.
  useEffect(() => {
    if (!waiting.length) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [waiting.length]);

  function pick(files: File[]) {
    setWaiting((list) => [
      ...list,
      ...files.map((file) => {
        const preview = URL.createObjectURL(file);
        previews.current.add(preview);
        return { id: nextId++, file, preview, caption: "", state: "ready" as const };
      }),
    ]);
  }

  const patch = (id: number, next: Partial<Waiting>) =>
    setWaiting((list) => list.map((w) => (w.id === id ? { ...w, ...next } : w)));

  function drop(w: Waiting) {
    URL.revokeObjectURL(w.preview);
    previews.current.delete(w.preview);
    setWaiting((list) => list.filter((x) => x.id !== w.id));
  }

  /** One at a time, so a lost signal costs one photo, not the batch. */
  async function send() {
    setBusy(true);
    for (const w of waiting) {
      patch(w.id, { state: "sending", error: undefined });
      try {
        const fd = new FormData();
        fd.set("project_id", projectId);
        fd.set("caption", w.caption);
        fd.set("file", await shrinkPhoto(w.file));
        fd.set("taken_at", new Date(w.file.lastModified || Date.now()).toISOString());
        if (dailyLogId) fd.set("daily_log_id", dailyLogId);
        if (geo) {
          fd.set("lat", String(geo.lat));
          fd.set("lng", String(geo.lng));
        }
        const res = await addPhotoAction(fd);
        if (!res.ok) {
          patch(w.id, { state: "failed", error: res.error });
          continue;
        }
        setPhotos((p) => [res.photo, ...p]);
        onAdded?.(res.photo);
        drop(w);
      } catch {
        patch(w.id, {
          state: "failed",
          error: "Not sent. Check the signal, then press Upload again.",
        });
      }
    }
    setBusy(false);
  }

  function locate() {
    if (!("geolocation" in navigator)) {
      setGeoStatus("Location is not available in this browser.");
      return;
    }
    setGeoStatus("Finding your location…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeo({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setGeoStatus(null);
      },
      () => setGeoStatus("No location. Photos will be saved without one."),
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  }

  return (
    <div className={cn("space-y-6", siteMode && "max-w-lg")}>
      {canEdit ? (
        <section className="grid gap-3 rounded-lg border p-4" aria-label="Add photos">
          <PhotoPicker onPick={pick} disabled={busy} />
          {waiting.length ? (
            <>
              <ul className="grid gap-2" data-testid="photos-waiting">
                {waiting.map((w) => (
                  <li key={w.id} className="flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element -- local preview */}
                    <img src={w.preview} alt="" className="bg-muted size-14 shrink-0 rounded-md object-cover" />
                    <div className="min-w-0 flex-1">
                      <Input
                        aria-label="Caption (optional)"
                        placeholder="Caption (optional)"
                        value={w.caption}
                        disabled={busy}
                        onChange={(e) => patch(w.id, { caption: e.target.value })}
                      />
                      {w.state === "sending" ? (
                        <p className="text-muted-foreground mt-1 text-xs">Sending…</p>
                      ) : null}
                      {w.error ? (
                        <p role="alert" className="text-destructive mt-1 text-xs">{w.error}</p>
                      ) : null}
                    </div>
                    <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => drop(w)}>
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Button type="button" variant="outline" size="sm" onClick={locate}>
                  {geo ? "Update location" : "Add my location"}
                </Button>
                <span className="text-muted-foreground" role="status">
                  {geo ? "Location will be saved with these photos" : (geoStatus ?? "Optional")}
                </span>
              </div>
              <Button type="button" className="h-12 text-base" disabled={busy} onClick={send}>
                {busy ? "Uploading…" : `Upload ${waiting.length === 1 ? "photo" : `${waiting.length} photos`}`}
              </Button>
            </>
          ) : null}
        </section>
      ) : null}

      {photos.length === 0 ? (
        <p className="text-muted-foreground text-sm">No photos yet.</p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {photos.map((p) => (
          <figure key={p.id} className="rounded-lg border p-3 text-sm">
            {p.file_id ? (
              <a href={p.url} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element -- auth-gated API image */}
                <img
                  src={p.url}
                  alt={p.caption}
                  loading="lazy"
                  className="bg-muted mb-2 h-40 w-full rounded-md object-cover"
                />
              </a>
            ) : (
              <div className="bg-muted mb-2 flex h-40 items-center justify-center rounded-md text-xs">
                No image stored
              </div>
            )}
            <figcaption className="font-medium">{p.caption}</figcaption>
            <p className="text-muted-foreground text-xs">
              {p.taken_by} · {formatDate(p.taken_at, { withTime: true })}
              {p.lat != null && p.lng != null ? " · location saved" : ""}
            </p>
          </figure>
        ))}
      </div>
    </div>
  );
}
