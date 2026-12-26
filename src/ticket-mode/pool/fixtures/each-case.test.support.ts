import type { EachCaseAct } from "./each-case.test.support.types.ts";

/**
 * Runs `act` on each item in turn, waiting for one to finish before the next begins.
 * @param items the items, in order
 * @param act what to do with one item
 */
export async function eachCaseAsync<T>(items: readonly T[], act: EachCaseAct<T>) {
  for (const item of items) await act(item);
}
