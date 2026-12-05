"use client";

import { Download, ExternalLink, FileText, X } from "lucide-react";
import { useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { previewKind, type PreviewFile } from "@/lib/files/preview-kind";
import { cn } from "@/lib/utils";
import styles from "@/modules/notes/notes.module.css";

function sizeText(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/**
 * Inline preview of an uploaded file (1.14.0): PDFs in the browser's own
 * viewer, images as images, anything else as a download. The file comes
 * from /api/files/<id>, which checks who may see it and only lets this
 * site frame it.
 */
export function FilePreview({ file, onClose }: { file: PreviewFile; onClose?: () => void }) {
  const kind = previewKind(file.mime);
  const [failed, setFailed] = useState(false);
  const src = `/api/files/${file.id}`;
  const download = `${src}?download=1`;
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="file-preview" data-kind={kind ?? "download"}>
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <FileText className="text-muted-foreground size-4 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={file.filename}>
            {file.filename}
          </p>
          <p className="text-muted-foreground text-[11px]">{sizeText(file.size_bytes)}</p>
        </div>
        <a
          href={src}
          target="_blank"
          rel="noreferrer"
          className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
          aria-label="Open in a new tab"
          title="Open in a new tab"
        >
          <ExternalLink />
        </a>
        <a
          href={download}
          className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
          aria-label="Download"
          title="Download"
        >
          <Download />
        </a>
        {onClose ? (
          <Button type="button" variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close preview" title="Close preview">
            <X />
          </Button>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1 flex-col p-3">
        {kind === "pdf" ? (
          // Chrome's PDF viewer will not draw inside a sandboxed frame, so
          // this frame is not sandboxed; the response itself only allows
          // this site to frame it (see src/lib/files/access.ts).
          <iframe
            key={file.id}
            src={`${src}#view=FitH`}
            title={`Preview of ${file.filename}`}
            className={styles.previewFrame}
            referrerPolicy="no-referrer"
            data-testid="file-preview-frame"
          />
        ) : kind === "image" && !failed ? (
          <div className="flex min-h-0 flex-1 overflow-auto">
            {/* eslint-disable-next-line @next/next/no-img-element -- authenticated file route, not a static asset */}
            <img
              key={file.id}
              src={src}
              alt={file.filename}
              className={styles.previewImage}
              onError={() => setFailed(true)}
              data-testid="file-preview-image"
            />
          </div>
        ) : (
          <div className="m-auto max-w-xs space-y-3 text-center text-sm">
            <p className="text-muted-foreground">
              {failed
                ? "This browser can't show this image here."
                : "No preview for this kind of file. Download it to open it."}
            </p>
            <a href={download} className={cn(buttonVariants({ size: "sm" }))} data-testid="file-preview-download">
              <Download data-icon="inline-start" />
              Download
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
