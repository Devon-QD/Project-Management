"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addPhotoAction } from "@/modules/field/actions";
import type { SitePhoto } from "@/modules/field/photos";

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
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [geo, setGeo] = useState<{ lat: number; lng: number } | null>(null);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  const big = siteMode ? "h-12 text-base" : undefined;

  function locate() {
    if (!("geolocation" in navigator)) {
      setGeoStatus("Location is not available in this browser.");
      return;
    }
    setGeoStatus("Locating…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeo({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setGeoStatus(null);
      },
      () => setGeoStatus("Location permission denied — saved without location."),
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  }

  return (
    <div className={`space-y-6 ${siteMode ? "max-w-lg" : ""}`}>
      {siteMode ? (
        <p className="text-muted-foreground text-sm">
          Site Mode: large tap targets for field capture.
        </p>
      ) : null}
      {canEdit ? (
        <form
          key={formKey}
          className="grid gap-3 rounded-none border p-4"
          action={(fd) =>
            start(async () => {
              setError(null);
              const res = await addPhotoAction(fd);
              if (res.ok) {
                setPhotos((p) => [res.photo, ...p]);
                onAdded?.(res.photo);
                setFormKey((k) => k + 1);
              } else setError(res.error);
            })
          }
        >
          <input type="hidden" name="project_id" value={projectId} />
          {dailyLogId ? (
            <input type="hidden" name="daily_log_id" value={dailyLogId} />
          ) : null}
          <Input
            name="file"
            type="file"
            accept="image/*"
            capture="environment"
            required
            aria-label="Photo"
            className={big}
          />
          <Input name="caption" placeholder="Caption" required className={big} />
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Button type="button" variant="outline" size="sm" onClick={locate}>
              {geo ? "Update location" : "Add my location"}
            </Button>
            <span className="text-muted-foreground">
              {geo
                ? `${geo.lat.toFixed(5)}, ${geo.lng.toFixed(5)}`
                : (geoStatus ?? "Location optional")}
            </span>
            {geo ? (
              <>
                <input type="hidden" name="lat" value={geo.lat} />
                <input type="hidden" name="lng" value={geo.lng} />
              </>
            ) : null}
          </div>
          <Button type="submit" disabled={pending} className={big}>
            {pending ? "Uploading…" : "Upload photo"}
          </Button>
          {error ? <p className="text-destructive text-xs">{error}</p> : null}
        </form>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {photos.map((p) => (
          <figure key={p.id} className="rounded-none border p-3 text-sm">
            {p.file_id ? (
              <a href={p.url} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element -- auth-gated API image */}
                <img
                  src={p.url}
                  alt={p.caption}
                  loading="lazy"
                  className="bg-muted mb-2 h-40 w-full object-cover"
                />
              </a>
            ) : (
              <div className="bg-muted mb-2 flex h-40 items-center justify-center text-xs">
                No image stored
              </div>
            )}
            <figcaption className="font-medium">{p.caption}</figcaption>
            <p className="text-muted-foreground text-xs">
              {p.taken_by} · {new Date(p.taken_at).toLocaleString()}
              {p.lat != null && p.lng != null
                ? ` · ${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}`
                : ""}
            </p>
          </figure>
        ))}
      </div>
    </div>
  );
}
