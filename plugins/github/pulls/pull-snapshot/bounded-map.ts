/** The most pull requests remembered as no longer open, and head readings of the merge bot kept. */
const REMEMBERED = 500;

/**
 * A map that forgets its oldest entry for a new one past `REMEMBERED`.
 * @param map the map to add to
 * @param key the key of the new entry
 * @param value the value of the new entry
 */
export function setInBoundedMap<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > REMEMBERED) map.delete(map.keys().next().value as string);
}
