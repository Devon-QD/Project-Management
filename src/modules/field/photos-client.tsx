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
}: {
  projectId: string;
  initial: SitePhoto[];
  canEdit: boolean;
  siteMode?: boolean;
}) {
  const [photos, setPhotos] = useState(initial);
  const [pending, start] = useTransition();

  return (
    <div className={`space-y-6 ${siteMode ? "max-w-lg" : ""}`}>
      {siteMode ? (
        <p className="text-muted-foreground text-sm">
          Site Mode: large tap targets for field capture.
        </p>
      ) : null}
      {canEdit ? (
        <form
          className="grid gap-3 rounded-md border p-4"
          action={(fd) =>
            start(async () => {
              const res = await addPhotoAction(fd);
              if (res.ok) setPhotos((p) => [res.photo, ...p]);
            })
          }
        >
          <input type="hidden" name="project_id" value={projectId} />
          <Input
            name="caption"
            placeholder="Caption"
            required
            className={siteMode ? "h-12 text-base" : undefined}
          />
          <Button
            type="submit"
            disabled={pending}
            className={siteMode ? "h-12 text-base" : undefined}
          >
            Capture photo
          </Button>
        </form>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {photos.map((p) => (
          <figure key={p.id} className="rounded-md border p-3 text-sm">
            <div className="bg-muted mb-2 flex h-28 items-center justify-center rounded text-xs">
              Photo stub
            </div>
            <figcaption className="font-medium">{p.caption}</figcaption>
            <p className="text-muted-foreground text-xs">
              {p.taken_by}
              {p.lat != null ? ` · ${p.lat.toFixed(3)}, ${p.lng?.toFixed(3)}` : ""}
            </p>
          </figure>
        ))}
      </div>
    </div>
  );
}
