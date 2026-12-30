// @ts-check
/** What a start of a reviewer by hand says. */

import type { LaunchedReviewer } from "./started-words.types.ts";

/**
 * What a start of a reviewer by hand says, here and through the board's `review` (HEY-5): the seat, the head, a claim it took over, and why it has none (A11-172), since nothing on GitHub shows that. PURE.
 *
 * @param launched what the reviewer answered the start with
 * @param url the pull request's address
 * @param head the head it was started at
 */
export function startedWords(launched: LaunchedReviewer, url: string, head: string): string {
  const { label, tookOver, unclaimed } = launched;
  const takeover = tookOver ? `; ${tookOver}` : "";
  const claimless = unclaimed === undefined ? "" : `; started without a claim on GitHub, because no other instance is seen: ${unclaimed}`;
  return `started ${label} for ${url} at ${head.slice(0, 8)}${takeover}${claimless}; its verdict posts as a review on the pull request`;
}
