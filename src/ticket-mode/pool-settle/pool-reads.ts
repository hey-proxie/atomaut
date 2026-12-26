import type { ReadOne, SweepRun } from "./pool-reads.types.ts";

/** The most reads one sweep has in flight: enough that the sweep is not the sum of its reads, few enough that GitHub's rate limits and the host's process table are not the sweep's to find. */
export const READS_AT_ONCE = 4;

/**
 * `read` of each of `items`, at most `limit` at a time, the answers in the order of `items`. A read that rejects rejects the whole, after the reads in flight have settled.
 * The code host answers each read as a promise, so a sweep that reads thirty pull requests would otherwise start thirty `gh` processes at once.
 * @param items the values to read, one read for each
 * @param read reads one item; `at` is that item's index in `items`
 * @param limit the most reads in flight at one time
 */
export async function readEach<T, R>(items: readonly T[], read: ReadOne<T, R>, limit: number = READS_AT_ONCE): Promise<R[]> {
  const answers: R[] = [];
  let next = 0;
  const worker = async (): Promise<void> => { while (next < items.length) { const at = next++; answers[at] = await read(items[at], at); } };
  const sweepers = Math.min(limit, items.length);
  throwFirstRefusal(await Promise.allSettled(Array.from({ length: sweepers }, worker)));
  return answers;
}

function throwFirstRefusal(settled: PromiseSettledResult<void>[]): void {
  const refused = settled.find((each): each is PromiseRejectedResult => each.status === "rejected");
  if (refused !== undefined) throw refused.reason;
}

/**
 * `run`, unless a run started through the same `running` is still under way for `owner`: then that one's promise, so a sweep that is called again while it waits on the code host (by its own timer, or by the watch that calls it first)
 * joins the one in progress and does not make a second pass over the same pull requests beside it.
 * @param running the promise of each owner's run still under way
 * @param owner the key whose run is tracked
 * @param run starts the sweep and resolves when it ends
 */
export function joinRunning(running: WeakMap<object, Promise<void>>, owner: object, run: SweepRun): Promise<void> {
  const under = running.get(owner);
  if (under !== undefined) return under;
  const mine = run();
  running.set(owner, mine);
  const done = (): void => { if (running.get(owner) === mine) running.delete(owner); };
  // eslint-disable-next-line unicorn/prefer-await -- the slot must free in the tick the sweep settles: an await frees it later, so a caller that awaits and sweeps again would join the finished run
  mine.then(done, done);
  return mine;
}
