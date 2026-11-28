/**
 * Reuse stored MSP/P6 UIDs on export so match-by-UID round-trips.
 * Sequential 1..n is the fallback when `import_uid` is missing or collides.
 */
export function assignExportUids(
  rows: { id: string; import_uid?: string | null }[]
): Map<string, number> {
  const used = new Set<number>();
  const map = new Map<string, number>();
  for (const row of rows) {
    const n = Number(row.import_uid);
    if (
      row.import_uid &&
      /^\d+$/.test(row.import_uid) &&
      Number.isInteger(n) &&
      n > 0 &&
      !used.has(n)
    ) {
      map.set(row.id, n);
      used.add(n);
    }
  }
  let next = 1;
  for (const row of rows) {
    if (map.has(row.id)) continue;
    while (used.has(next)) next += 1;
    map.set(row.id, next);
    used.add(next);
    next += 1;
  }
  return map;
}

export function assignExportMspUids(
  rows: { id: string; msp_uid?: number | null }[]
): Map<string, number> {
  return assignExportUids(
    rows.map((r) => ({
      id: r.id,
      import_uid: r.msp_uid != null && r.msp_uid > 0 ? String(r.msp_uid) : null,
    }))
  );
}
