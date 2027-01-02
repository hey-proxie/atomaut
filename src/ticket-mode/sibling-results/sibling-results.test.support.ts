/** Finished siblings as the board saves them, for the tests of HEY-656. */
import { saveLeftovers } from "./file.ts";
import { placesOf } from "./places.ts";
import { ASKS_SINCE } from "./proposal.ts";
import { leftoversOf } from "./read.ts";
import { marked, sharedReasons } from "./reasons.ts";
import { foundBy, REPLAYED } from "./replay.fixtures.test.support.ts";
import type { SavedSibling } from "./sibling-results.test.types.ts";
import type { Leftover } from "./sibling-results.types.ts";

/** A leftover of `ticket` at `place` for `reason`. */
export const leftover = (ticket: string, place: string, reason = "The page's own time"): Leftover => marked({ place, reason }, ticket);

/** Saves the three real results as the finished children of `parent` in `stateDirectory`. */
export async function saveReplayed(stateDirectory: string, parent: string): Promise<void> {
  for (const [at, ticket] of REPLAYED.entries()) {
    const key = ticket.toUpperCase();
    await saveSibling(stateDirectory, { ticket: key, parent, at, leftovers: leftoversOf(foundBy(ticket)).map((found) => marked(found, key)) });
  }
}

/** Saves in `stateDirectory` what a finished sibling left: its `ticket`, `parent`, the time `at` it was saved, when it `endedAt` (new enough to ask unless said, and left out with `hasNoEnd`) and its `leftovers`, with the reasons these share among themselves. */
export function saveSibling(stateDirectory: string, { ticket, parent, at = 1, endedAt = ASKS_SINCE, hasNoEnd, leftovers }: SavedSibling): Promise<void> {
  return saveLeftovers(stateDirectory, { v: 1, ticket, parent, at, ...(!hasNoEnd && { endedAt }), pulls: [], leftovers, shared: sharedReasons(placesOf(leftovers)) });
}
