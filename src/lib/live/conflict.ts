import { CONFLICT_ERROR, CONFLICT_MESSAGE } from "@/lib/live/types";

/** True when the client sent a stamp and the stored row has a different one. */
export function isStaleStamp(
  current: string | null | undefined,
  expected: string | null | undefined
): boolean {
  const exp = (expected ?? "").trim();
  if (!exp) return false;
  const cur = (current ?? "").trim();
  return Boolean(cur) && cur !== exp;
}

/** True when the client sent a version and it does not match the stored row. */
export function isStaleVersion(
  current: number | undefined,
  expected: number | null | undefined
): boolean {
  if (expected == null) return false;
  return current !== expected;
}

export function expectedStampFromForm(
  formData: FormData,
  key = "expected_updated_at"
): string {
  return String(formData.get(key) ?? "").trim();
}

export function conflictResult<T extends Record<string, unknown>>(extra?: T) {
  return {
    ok: false as const,
    error: CONFLICT_ERROR,
    message: CONFLICT_MESSAGE,
    ...(extra ?? {}),
  };
}
