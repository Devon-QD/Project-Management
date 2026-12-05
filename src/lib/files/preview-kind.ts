/**
 * What the inline file preview can show (1.14.0). Client-safe: the route's
 * access rules live in src/lib/files/access.ts.
 */
export type FilePreviewKind = "pdf" | "image";

// HEIC stays inline as before (Safari shows it; elsewhere the pane falls
// back to a download link when the image fails to load). SVG never: it can
// carry script.
const IMAGE_MIME = /^image\/(png|jpe?g|gif|webp|avif|bmp|heic|heif)$/i;

/** "pdf", "image", or null for "download it". */
export function previewKind(mime: string | null | undefined): FilePreviewKind | null {
  const m = (mime ?? "").split(";")[0]!.trim().toLowerCase();
  if (m === "application/pdf") return "pdf";
  if (IMAGE_MIME.test(m)) return "image";
  return null;
}

export type PreviewFile = {
  id: string;
  filename: string;
  mime: string;
  size_bytes: number;
};
