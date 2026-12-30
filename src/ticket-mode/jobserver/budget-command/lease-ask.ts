// @ts-check
/** What a lease is asked with, and how the wait for it is made known. */
import type { Ask, BudgetRequest, CommandDependencies, LeaseAsk } from "../index.types.ts";

/** The request for `name` of the process `pid` of `dependencies`, with the `jobs` (atomaut's own, when `ownJobs` says so), `minJobs` and `memoryBytes` named, as one process's `single` total when that is asked (HEY-249), or `elastic` (HEY-291). PURE. */
export function askOf({ pid }: CommandDependencies, { jobs, ownJobs, minJobs, memoryBytes, single, elastic }: BudgetRequest, name: string): Ask {
  return { pid, name, ...(single && { single }), ...(elastic && { elastic }), ...(jobs !== undefined && { jobs }), ...(ownJobs && { ownJobs }), ...(minJobs !== undefined && { minJobs }), ...(memoryBytes !== undefined && { memoryBytes }) };
}

/** The answer of `ask`, with the wait for it named by `leaseWait` to the suite slot this process may run in, so it is not taken for idle (HEY-506). */
export async function namedWait<T>({ leaseWait }: CommandDependencies, ask: LeaseAsk<T>): Promise<T> {
  const answered = await leaseWait?.();
  try {
    return await ask();
  } finally {
    await answered?.();
  }
}
