import {
  UNSUPPORTED_STASH_MAX_BYTES,
  type UnsupportedField,
} from "@/modules/schedule/import/types";

export type UnsupportedStash = {
  unsupported: UnsupportedField[];
  truncated: boolean;
  bytes: number;
};

/** Keep typed unsupported rows + samples, size-capped, for a later mapper. */
export function stashUnsupported(
  unsupported: UnsupportedField[]
): UnsupportedStash {
  const clone: UnsupportedField[] = unsupported.map((u) => ({
    area: u.area,
    field: u.field,
    count: u.count,
    sample: u.sample ? u.sample.slice(0, 80) : null,
  }));
  let truncated = false;
  let json = JSON.stringify({ unsupported: clone });
  if (json.length > UNSUPPORTED_STASH_MAX_BYTES) {
    for (const u of clone) u.sample = null;
    json = JSON.stringify({ unsupported: clone });
    truncated = true;
  }
  if (json.length > UNSUPPORTED_STASH_MAX_BYTES) {
    const slim = clone.map((u) => ({
      area: u.area,
      field: u.field,
      count: u.count,
      sample: null as string | null,
    }));
    while (
      slim.length &&
      JSON.stringify({ unsupported: slim }).length > UNSUPPORTED_STASH_MAX_BYTES
    ) {
      slim.pop();
    }
    json = JSON.stringify({
      unsupported: slim,
      dropped: clone.length - slim.length,
    });
    truncated = true;
  }
  return { unsupported: clone, truncated, bytes: json.length };
}

export function stashUnsupportedJson(unsupported: UnsupportedField[]): string {
  const stash = stashUnsupported(unsupported);
  const body =
    stash.bytes <= UNSUPPORTED_STASH_MAX_BYTES
      ? { unsupported: stash.unsupported, truncated: stash.truncated }
      : { unsupported: stash.unsupported.slice(0, 20), truncated: true };
  return JSON.stringify(body).slice(0, UNSUPPORTED_STASH_MAX_BYTES);
}
