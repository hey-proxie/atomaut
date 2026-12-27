// @ts-check
import type { MergedPrNamed, OpenPrsNamed } from "./claim-stall.types.ts";
import { prMention } from "../claim-stall/stall-causes-and-claim-readings.ts";
export { doesPathExist, statMtime } from "./pane-and-restart-reads.ts";
export { writeJsonObject } from "./nudge-memory.ts";

/**
 * `interrupt` (#3535) is a closed row's per-row instance caught mid-turn: the performer stops it, with no prompt
 *
 * `tracker` (agent-org#834) is the declared key of the tracker the row is in, and ABSENT for the home tracker's: `row` is a number in THAT tracker's
 * repository, so the performer reads its labels, posts its comment and declines it there. The tick that read the row fills it (`claim-stall-tick.ts`).
 */

/**
 * @param release a release whose `why` is "merged" @returns {string}
 * @param release.mergedPr the number
 * @param release.mergedPrRepoKey the string
 */
export function mergedPrMention(release: MergedPrNamed): string {
  return prMention(Number(release.mergedPr), release.mergedPrRepoKey);
}

/**
 * @param release @returns {string} its open pull requests, comma-joined, each with its repository
 * @param release.openPrs the list of number
 * @param release.openPrRepoKeys the list of string
 */
export function openPrMentions(release: OpenPrsNamed): string {
  return (release.openPrs ?? []).map((n, i) => prMention(n, release.openPrRepoKeys?.[i])).join(", ");
}

/** a pull request GitHub says closed the row: ANY of them, in any tracked repository */
