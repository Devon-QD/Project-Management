import { randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";

export type SitePhoto = {
  id: string;
  org_id: string;
  project_id: string;
  caption: string;
  taken_at: string;
  taken_by: string;
  // stub URL — no blob store
  url: string;
  lat: number | null;
  lng: number | null;
};

const photos: SitePhoto[] = [
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    project_id: DEMO_PROJECT_ID,
    caption: "West berth strip-out",
    taken_at: "2026-01-09T14:00:00Z",
    taken_by: "Sara Site",
    url: "/placeholder-photo.svg",
    lat: 10.683,
    lng: -61.633,
  },
];

export function listPhotos(projectId: string) {
  return photos.filter((p) => p.project_id === projectId);
}

export function addPhoto(input: Omit<SitePhoto, "id">) {
  const row: SitePhoto = { ...input, id: randomUUID() };
  photos.push(row);
  return row;
}
