import Image from "next/image";

import { cn } from "@/lib/utils";

export type PhotoItem = {
  id: string;
  src: string;
  alt: string;
};

type PhotoGridProps = {
  photos: PhotoItem[];
  className?: string;
  onSelect?: (photo: PhotoItem) => void;
};

export function PhotoGrid({ photos, className, onSelect }: PhotoGridProps) {
  if (photos.length === 0) {
    return <p className="text-muted-foreground text-sm">No photos yet.</p>;
  }

  return (
    <ul
      className={cn(
        "grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4",
        className
      )}
    >
      {photos.map((photo) => (
        <li key={photo.id}>
          <button
            type="button"
            className="bg-muted relative aspect-square w-full overflow-hidden rounded-lg"
            onClick={() => onSelect?.(photo)}
          >
            <Image
              src={photo.src}
              alt={photo.alt}
              fill
              className="object-cover"
              sizes="(max-width: 768px) 50vw, 25vw"
            />
          </button>
        </li>
      ))}
    </ul>
  );
}
