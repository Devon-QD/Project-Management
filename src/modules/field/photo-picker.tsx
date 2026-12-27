"use client";

import { Camera, Images } from "lucide-react";
import { useRef } from "react";

import { Button } from "@/components/ui/button";

/** Longest side sent. Phone originals are 4 to 12 MB, slow on a site signal. */
const MAX_SIDE = 2400;

/**
 * Shrink a large photo before it is sent. Anything the browser cannot read
 * (HEIC on some phones) goes up as it is; the original is never lost.
 */
export async function shrinkPhoto(file: File): Promise<File> {
  if (file.size < 1_500_000 || typeof createImageBitmap !== "function") return file;
  try {
    const image = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    const blob = await new Promise<Blob | null>((done) =>
      canvas.toBlob(done, "image/jpeg", 0.85)
    );
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", {
      type: "image/jpeg",
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  }
}

/** Two clear choices: take a photo now, or pick ones already on the phone. */
export function PhotoPicker({
  onPick,
  multiple = true,
  disabled,
}: {
  onPick: (files: File[]) => void;
  multiple?: boolean;
  disabled?: boolean;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const take = (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])];
    // Cleared so the same photo can be picked again after a failure.
    input.value = "";
    if (files.length) onPick(files);
  };
  return (
    <div className="grid grid-cols-2 gap-2">
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-label="Take a photo"
        onChange={(e) => take(e.currentTarget)}
      />
      <input
        ref={gallery}
        type="file"
        accept="image/*"
        multiple={multiple}
        className="sr-only"
        tabIndex={-1}
        aria-label="Choose photos"
        onChange={(e) => take(e.currentTarget)}
      />
      <Button type="button" variant="outline" className="h-12" disabled={disabled} onClick={() => camera.current?.click()}>
        <Camera aria-hidden /> Take photo
      </Button>
      <Button type="button" variant="outline" className="h-12" disabled={disabled} onClick={() => gallery.current?.click()}>
        <Images aria-hidden /> Choose {multiple ? "photos" : "photo"}
      </Button>
    </div>
  );
}
