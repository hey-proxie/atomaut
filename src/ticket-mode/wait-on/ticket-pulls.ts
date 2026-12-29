// @ts-check
/** module: which pull request of another ticket ends a wait for it to be opened or merged (HEY-557), for a live run's reading and a queued run's alike */
import type { PullState } from "../../plugins/contracts/tracker-records.types.ts";
import type { TicketPull, TicketUntil } from "./index.types.ts";

/** The addresses of the pull requests of `pulls` that have merged: at the first read of a wait, those that do not count for it. PURE. */
export const mergedPullsOf = (pulls: Readonly<Record<string, PullState>>): string[] =>
  Object.entries(pulls).flatMap(([url, state]) => (state === "merged" ? [url] : []));

/**
 * The pull request that ends a wait on a ticket, or undefined while none does. An `opened` wait ends on an open pull request, or on one that merged since the wait was first read; a `merged` wait on the latter alone. PURE.
 * @param until what of the ticket the wait ends on
 * @param pulls the state of each pull request the ticket links, by address
 * @param mergedBefore the addresses that had merged when the wait was first read
 */
export function endingPull(until: Exclude<TicketUntil, "done">, pulls: Readonly<Record<string, PullState>>, mergedBefore: readonly string[]): TicketPull | undefined {
  const open = until === "opened" ? Object.keys(pulls).find((url) => pulls[url] === "open") : undefined;
  if (open !== undefined) return { url: open, state: "open" };
  const merged = mergedPullsOf(pulls).find((url) => !mergedBefore.includes(url));
  return merged === undefined ? undefined : { url: merged, state: "merged" };
}
