// @ts-check
/**
 * The cycle reading of a hold: a hold whose `--until=closed #N` names a row that waits, through its pull request, on the held pull request.
 * This module is a leaf: it makes no `gh` call and knows nothing of how a refusal is worded, so the caller reads the parties and hands them over.
 */

import { isItemWait } from "./wait-condition.ts";
import type { Wait } from "./wait-condition.ts";

/**
 * A row or pull request as the cycle sees it. `key` and every `closes` entry are `owner/repo#n`, lower-cased; `home` is the repository a bare `#n` in `waits` names (the party's own).
 * `closes` lists the rows a pull request closes (a row has none).
 */
export type CycleParty = { key: string, home: string, waits: Wait[], closes: string[] };

/**
 * The chain that closes the cycle, or `null` when the hold closes none. `held` is the pull request the hold is taken on, `target` the row its `--until=closed` names, and `closing`
 * the open pull requests that close the target. The path starts and ends at the held pull request: `[held, target, closing, held]` when a closing pull request waits on it, or
 * `[held, target, held]` when the target itself does. The held pull request is excluded from `closing` (a pull request that closes its own target is not a second party).
 * Neither party of a cycle can move, so a hold that closes one is refused before anything is written.
 * An edge the caller could not read is not an edge, so a cycle is named only on a path that was actually read.
 * Only one hop past the target is read: the target's waits and its open pull requests' waits, which is what the row names.
 * @param held the pull request the hold is taken on
 * @param target the row its `--until=closed` names
 * @param closing the open pull requests that close the target
 * @returns the chain, or `null`
 */
export function holdCycleOf(held: CycleParty, target: CycleParty, closing: CycleParty[]): string[] | null {
  const direct = leadsBack(target, held);
  if (direct !== null) return [held.key, ...direct];
  for (const pr of closing) {
    const back = pr.key === held.key ? null : leadsBack(pr, held);
    if (back !== null) return [held.key, target.key, ...back];
  }
  return null;
}

/**
 * The waiter's own path to `held`: `[waiter, held]` for `merged <held>`, or `[waiter, row, held]` for `closed <row>` where `held` closes `row`. Only the two item states
 * name a cycle: a release fact or a label is not a wait on a pull request's merge.
 * @param waiter the party whose waits are read
 * @param held the held pull request
 * @returns the path to `held`, or `null`
 */
function leadsBack(waiter: CycleParty, held: CycleParty): string[] | null {
  for (const wait of waiter.waits) {
    const path = pathThrough(wait, waiter, held);
    if (path !== null) return path;
  }
  return null;
}

function pathThrough(wait: Wait, waiter: CycleParty, held: CycleParty): string[] | null {
  if (!isItemWait(wait)) return null;
  const key = refKey(wait.repo, wait.number, waiter.home);
  if (wait.state === "merged" && key === held.key) return [waiter.key, held.key];
  if (wait.state === "closed" && held.closes.includes(key)) return [waiter.key, key, held.key];
  return null;
}

/**
 * `owner/repo#n` for a reference, lower-cased: GitHub's names are case-insensitive and `closedRefsOf` lower-cases the repository it reads. A bare `#n` (`repo` `null`) names `home`.
 * @param repo the repository, or `null` for a bare `#n`
 * @param number the item's number
 * @param home the repository a bare `#n` names
 * @returns the lower-cased `owner/repo#n` key
 */
export function refKey(repo: string | null, number: number, home: string): string {
  return `${(repo ?? home).toLowerCase()}#${number}`;
}

/**
 * The cycle as prose for a refusal: `a11ign/agent-org#1365, which waits on a11ign/a11ign#1325, which waits on a11ign/agent-org#1378, which waits on a11ign/agent-org#1365`. Every step is a
 * wait in the sense that matters here: a row closed by a pull request cannot be done before that pull request merges.
 * @param path @returns {string}
 */
export function holdCycleText(path: string[]): string {
  const [first, ...waits] = path;
  return `${first}${waits.map((key) => `, which waits on ${key}`).join("")}`;
}
