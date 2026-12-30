// @ts-check
/** module: a map that holds only the latest entries, so a board that runs for months holds no more */

/** How many transcripts each pool remembers, found and last read: the oldest is forgotten first, so a board that runs for months holds no more than this. */
const REMEMBERED = 200;

/**
 * Remember `value` under `key`, forgetting the oldest entry past {@link REMEMBERED}.
 *
 * @param map the map to remember in
 * @param key the key the value is kept under
 * @param value the value to keep
 */
export function remember<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > REMEMBERED) map.delete(map.keys().next().value as string);
}
