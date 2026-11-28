/** Outline WBS helpers (1, 1.1, 1.2.1). Never overwrite a non-empty stored code. */

export type WbsNode = {
  id: string;
  parent_id: string | null;
  wbs_code?: string | null;
};

export function trimWbs(code: string | null | undefined): string {
  return (code ?? "").trim();
}

export function siblingIndex(
  code: string | null | undefined,
  parentCode: string | null | undefined
): number | null {
  const c = trimWbs(code);
  if (!c) return null;
  const parent = trimWbs(parentCode);
  if (!parent) {
    const parts = c.split(".");
    if (parts.length !== 1) return null;
    const n = Number(parts[0]);
    return Number.isInteger(n) && n > 0 ? n : null;
  }
  const prefix = `${parent}.`;
  if (!c.startsWith(prefix)) return null;
  const first = c.slice(prefix.length).split(".")[0] ?? "";
  const n = Number(first);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Next sibling code under parent (root → 1, 2; under 1.2 → 1.2.1). */
export function nextSiblingCode(
  siblings: { wbs_code?: string | null }[],
  parentCode: string | null | undefined
): string {
  const parent = trimWbs(parentCode);
  let max = 0;
  for (const s of siblings) {
    const n = siblingIndex(s.wbs_code, parent || null);
    if (n != null && n > max) max = n;
  }
  const next = max + 1;
  return parent ? `${parent}.${next}` : `${next}`;
}

/**
 * Outline codes from MSP-style outline levels. Keeps non-empty `wbs`.
 * Empty rows get the next sibling under the current parent level.
 */
export function outlineCodesFromLevels(
  items: { outlineLevel: number; wbs?: string | null }[]
): string[] {
  const stack: { level: number; code: string }[] = [];
  const usedFor = new Map<string, Set<number>>();
  return items.map((t) => {
    while (stack.length && stack[stack.length - 1]!.level >= t.outlineLevel) {
      stack.pop();
    }
    const parentCode = stack.length ? stack[stack.length - 1]!.code : "";
    const existing = trimWbs(t.wbs);
    const used = usedFor.get(parentCode) ?? new Set<number>();
    usedFor.set(parentCode, used);
    if (existing) {
      const idx = siblingIndex(existing, parentCode || null);
      if (idx != null) used.add(idx);
      stack.push({ level: t.outlineLevel, code: existing });
      return existing;
    }
    let n = 1;
    while (used.has(n)) n += 1;
    used.add(n);
    const code = parentCode ? `${parentCode}.${n}` : `${n}`;
    stack.push({ level: t.outlineLevel, code });
    return code;
  });
}

/**
 * Fill empty `wbs_code` from the parent_id tree. Existing codes stay as-is
 * (imported Adventure Housing / MSP WBS).
 */
export function plannedOutlineCodes(tasks: WbsNode[]): Map<string, string> {
  const ids = new Set(tasks.map((t) => t.id));
  const byParent = new Map<string | null, WbsNode[]>();
  for (const t of tasks) {
    const key = t.parent_id && ids.has(t.parent_id) ? t.parent_id : null;
    const list = byParent.get(key) ?? [];
    list.push(t);
    byParent.set(key, list);
  }
  const out = new Map<string, string>();
  function walk(parentId: string | null, parentCode: string) {
    const siblings = byParent.get(parentId) ?? [];
    const used = new Set<number>();
    for (const s of siblings) {
      const idx = siblingIndex(s.wbs_code, parentCode || null);
      if (trimWbs(s.wbs_code) && idx != null) used.add(idx);
    }
    let next = 1;
    for (const s of siblings) {
      const existing = trimWbs(s.wbs_code);
      if (existing) {
        out.set(s.id, existing);
        walk(s.id, existing);
        continue;
      }
      while (used.has(next)) next += 1;
      const code = parentCode ? `${parentCode}.${next}` : `${next}`;
      used.add(next);
      next += 1;
      out.set(s.id, code);
      walk(s.id, code);
    }
  }
  walk(null, "");
  return out;
}

export function fileHasWbsCodes(
  items: { wbs?: string | null }[]
): boolean {
  return items.some((t) => trimWbs(t.wbs).length > 0);
}
