"use client";

import { useCallback, useState } from "react";
import { Upload } from "lucide-react";

import { cn } from "@/lib/utils";

type FileDropzoneProps = {
  onFiles?: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  className?: string;
  label?: string;
  hint?: string;
};

export function FileDropzone({
  onFiles,
  accept,
  multiple = true,
  className,
  label = "Drop files here",
  hint = "or click to browse",
}: FileDropzoneProps) {
  const [dragging, setDragging] = useState(false);

  const handleFiles = useCallback(
    (list: FileList | null) => {
      if (!list || !onFiles) return;
      onFiles(Array.from(list));
    },
    [onFiles]
  );

  return (
    <label
      className={cn(
        "motion-safe border-border bg-card flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center",
        dragging && "border-primary bg-primary/5",
        className
      )}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        handleFiles(e.dataTransfer.files);
      }}
    >
      <Upload className="text-muted-foreground mb-3 size-8" aria-hidden />
      <span className="text-foreground text-sm font-medium">{label}</span>
      <span className="text-muted-foreground mt-1 text-xs">{hint}</span>
      <input
        type="file"
        className="sr-only"
        accept={accept}
        multiple={multiple}
        onChange={(e) => handleFiles(e.target.files)}
      />
    </label>
  );
}
