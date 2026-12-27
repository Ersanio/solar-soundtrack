/** Whether two plain values say the same: primitives, and arrays, maps, sets and objects of them. */
export function alike(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }

  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }

  if (a instanceof Map || b instanceof Map) {
    return a instanceof Map && b instanceof Map && alike([...a], [...b]);
  }

  if (a instanceof Set || b instanceof Set) {
    return a instanceof Set && b instanceof Set && alike([...a], [...b]);
  }

  if (Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }

  const [ours, theirs] = [Object.entries(a), new Map(Object.entries(b))];
  return (
    ours.length === theirs.size &&
    ours.every(([key, value]) => theirs.has(key) && alike(value, theirs.get(key)))
  );
}
