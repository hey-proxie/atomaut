// @ts-check
/** module: the board log's lines for the pull requests a source lists and stops listing (HEY-635), so that an item nobody sees afterwards can still be told from one that was never there. */
import { log } from "../pool/pool-state.ts";
import type { BoardSignal } from "./store.types.ts";

/** The head a pull request's item names: the word after its first "at". */
const HEAD_NAMED = / at (\w+)/;

/** What `item` is about: its pull request and head. PURE. */
const listedAs = (item: BoardSignal): string => `${item.target} ${HEAD_NAMED.exec(item.reason)?.[1]}`;

/**
 * Say in the board's log, under `source`, each item of `after` that `before` did not hold in the same words, and each pull request and head of `before` that `after` lists no more.
 * @param source the word each line begins with
 * @param before the items as last written
 * @param after the items written now
 */
export function logListings(source: string, before: readonly BoardSignal[], after: readonly BoardSignal[]): void {
  for (const item of after) if (before.every((was) => was.target !== item.target || was.reason !== item.reason)) log(`${source}: listed: ${item.reason}`);
  const still = new Set(after.map(listedAs));
  for (const item of before) if (!still.has(listedAs(item))) log(`${source}: listed no more: ${item.reason}`);
}
