import type { ReadStarter, SettleOptions } from "./shared-read.types.ts";

/**
 * `load`, started once for `key` however many callers ask while it runs: they all get its answer. The entry is let go when it settles, unless a newer one took its place.
 * @param running the reads in flight, by key
 * @param key the key the read is shared under
 * @param load starts the read
 */
export function sharedRead<T>(running: Map<string, Promise<T>>, key: string, load: ReadStarter<T>): Promise<T> {
  const held = running.get(key);
  if (held !== undefined) return held;
  const reading: Promise<T> = settleAndForget({ running, key, load, currentRead: () => reading });
  running.set(key, reading);
  return reading;
}

/**
 * Runs `load` and, once it settles, lets `key` go unless `currentRead` says a newer read took its place.
 * @param options the reads in flight, the key the read is shared under, the read itself, and the read that is current for the key
 * @param options.running the reads in flight, by key
 * @param options.key the key the read is shared under
 * @param options.load starts the read
 * @param options.currentRead the read that is current under the key
 */
async function settleAndForget<T>({ running, key, load, currentRead }: SettleOptions<T>): Promise<T> {
  try {
    return await load();
  } finally {
    if (running.get(key) === currentRead()) running.delete(key);
  }
}
