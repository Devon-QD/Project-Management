import { persistGlobal, touch } from "@/lib/persistence/state";

/**
 * Typed repository contract (3NF plan Phase A).
 * MemoryRepo wraps persistent arrays. Mutate + `flushPersistence` (user save)
 * writes SQL and LISTEN/NOTIFY; persist ticks do not notify.
 */

export type Repo<T extends { id: string }> = {
  list(pred?: (row: T) => boolean): T[];
  get(id: string): T | null;
  create(row: T): T;
  update(id: string, patch: Partial<T>): T | null;
  remove(id: string): boolean;
};

function bump(key?: string) {
  if (key) touch(key);
  else persistGlobal().kick?.();
}

export function memoryRepo<T extends { id: string }>(
  rows: T[],
  key?: string
): Repo<T> {
  return {
    list(pred) {
      return pred ? rows.filter(pred) : [...rows];
    },
    get(id) {
      return rows.find((r) => r.id === id) ?? null;
    },
    create(row) {
      rows.push(row);
      bump(key);
      return row;
    },
    update(id, patch) {
      const i = rows.findIndex((r) => r.id === id);
      if (i < 0) return null;
      rows[i] = { ...rows[i]!, ...patch, id };
      bump(key);
      return rows[i]!;
    },
    remove(id) {
      const i = rows.findIndex((r) => r.id === id);
      if (i < 0) return false;
      rows.splice(i, 1);
      bump(key);
      return true;
    },
  };
}
