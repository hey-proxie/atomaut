/**
 * Work that is started and not waited for where it starts: what runs once it has ended, and what waits its turn behind it.
 *
 * @module
 */
import type { EndHandler, RunningWork, WorkStart } from "./running-work.types.ts";

/**
 * Holds `work` in `running` under `key` until it ends, and gives it back. Newer work held under the same key stays.
 * @param running the work under way, by key
 * @param key what the work is for
 * @param work the work under way
 */
export function holdWhileRunning<Key, Held extends Promise<unknown>, Work extends Held>(running: RunningWork<Key, Held>, key: Key, work: Work): Work {
  running.set(key, work);
  onceEnded(work, () => { if (running.get(key) === work) running.delete(key); });
  return work;
}

/**
 * Runs `then` as soon as `work` has ended, however it ended: before anything that awaits `work` afterwards goes on, so a slot it frees is free for them. A failure of `work` is left to whoever awaits it.
 * @param work the work under way
 * @param then what its end sets free
 */
export function onceEnded(work: Promise<unknown>, then: EndHandler): void {
  void work.then(then, then);
}

/**
 * Starts `work` once `earlier` has ended, however it ended.
 * @param earlier the work to wait for
 * @param work starts the work
 */
export async function startAfter<T>(earlier: Promise<unknown>, work: WorkStart<T>): Promise<T> {
  await Promise.allSettled([earlier]);
  return work();
}
