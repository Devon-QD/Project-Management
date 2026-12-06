/**
 * Whether two values hold the same data (1.32.1). Arrays, plain objects,
 * typed arrays, Dates, Maps and Sets are compared by what they hold;
 * anything else with === (NaN equals NaN). Stops at the first difference.
 *
 * Made for server-rendered props: a page refresh sends every prop as a new
 * object even when nothing in it changed, and the Gantt would rebuild its
 * rows and links (hundreds of ms on a large plan) for the same schedule.
 * The values are what came over the wire, so there are no cycles.
 */
const hasOwn = Object.prototype.hasOwnProperty;

export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    // NaN is the one value not equal to itself.
    return a !== a && b !== b;
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const x = a[i];
      const y = b[i];
      if (x !== y && !sameData(x, y)) return false;
    }
    return true;
  }
  if (Array.isArray(b)) return false;
  const proto = Object.getPrototypeOf(a);
  if (proto !== Object.getPrototypeOf(b)) return false;
  if (proto === Object.prototype || proto === null) {
    // Plain objects, the bulk of it: no key arrays, primitives in line.
    const ao = a as Record<string, unknown>;
    const bo = b as Record<string, unknown>;
    for (const k in ao) {
      const x = ao[k];
      const y = bo[k];
      if (x === y) {
        if (y === undefined && !hasOwn.call(bo, k)) return false;
        continue;
      }
      if (typeof x !== "object" || typeof y !== "object" || x === null || y === null) {
        if (x !== x && y !== y) continue;
        return false;
      }
      if (!sameData(x, y)) return false;
    }
    // And no key in b that a lacks.
    for (const k in bo) if (!hasOwn.call(ao, k)) return false;
    return true;
  }
  if (ArrayBuffer.isView(a)) {
    const x = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const bv = b as ArrayBufferView;
    const y = new Uint8Array(bv.buffer, bv.byteOffset, bv.byteLength);
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
  }
  if (a instanceof Date) return sameData((a as Date).getTime(), (b as Date).getTime());
  if (a instanceof Map) {
    const m = b as Map<unknown, unknown>;
    if (a.size !== m.size) return false;
    for (const [k, v] of a) if (!m.has(k) || !sameData(v, m.get(k))) return false;
    return true;
  }
  if (a instanceof Set) {
    const set = b as Set<unknown>;
    if (a.size !== set.size) return false;
    for (const v of a) if (!set.has(v)) return false;
    return true;
  }
  // Class instances: only the same instance counts.
  return false;
}
