// @ts-check

export const MS_PER_SECOND = 1000;

/** What `withinTime` rejects with, so a caller can turn it into its own kind of refusal. */
export class TimeLimitError extends Error {}

/**
 * `promise`, or a rejection `` `<what>` did not finish within <n>s `` when `ms` passes first. The timer is cleared as soon as `promise` settles, so a settled wait leaves nothing behind.
 * With no live handle the event loop empties and Node exits 13 silently when nothing can settle the wait. The timer is not unref'd on purpose, so that wait becomes this message after `ms`.
 * @param ms the bound on the wait, in ms
 * @param what the step, as the message names it
 * @param promise the wait to bound: `ms` passes first and it becomes a rejection
 */
export function withinTime<T>(ms: number, what: string, promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeLimitError(`\`${what}\` did not finish within ${ms / MS_PER_SECOND}s`)), ms);
  });
  // eslint-disable-next-line unicorn/prefer-await -- an async function settles a turn later, and the queue's pass then sees a read end too soon (pool-start-reads.test.ts)
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}
