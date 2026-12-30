/**
 * B4: no two rows are worked on the same file at once. A row's Region is compared with the files of the open pull requests, and with the Regions of the rows already claimed.
 * The two verdicts are here, both pure; how each side is compared and read is in `./file-overlap-rule/`.
 */

import { splitRegionEntry } from "../../region-paths/region-entries.ts";
import type { ClaimedRegionOptions, OverlapOptions, OverlapVerdict } from "./file-overlap-rule.types.ts";
import { firstClaimedOverlap } from "./file-overlap-rule/claimed-row-overlap.ts";
import type { ClaimedRow } from "./file-overlap-rule/claimed-row-overlap.types.ts";
import { isExcludedFromOverlap, regionEntriesOf } from "./file-overlap-rule/compared-paths.ts";
import { closedRowsOf, firstOverlapRefusal } from "./file-overlap-rule/open-pull-overlap.ts";
import type { OtherPr } from "./file-overlap-rule/open-pull-overlap.types.ts";

export { declaredClosedRows, lookupBlockersOf, lookupOpenPrFiles } from "./open-pr-file-reads.ts";

/**
 * THE VERDICT, PURE. It intersects the changed-file lists, with no hotspot list to maintain, so it catches a file nobody has flagged yet.
 *
 * @param myFiles this row's own declared Region paths, files and directory prefixes ending in `/`; changesets are excluded here, so either side can pass a raw list
 * @param otherPrFiles every other open PR: its changed files, the count GitHub reports for them, the rows its body declares it closes, whether it is held, and for a PR of another repository its `repo` and `repoKey`; absent means the first repository, and a Region entry is compared only with the files of the repository it is prefixed for
 * @param given what the asking row is known of
 * @param given.rowNumber the number of the row being asked about, so its own pull request can be excluded; absent excludes nothing
 * @param given.blockersOf the rows blocking a given row, asked only for a held PR that overlaps; absent excludes nothing
 * @param given.adoptedBranch the branch of the tree `--adopt` is resuming, whose open PR is this row's own work even when it declares `Closes: none`
 * @returns a number for a pull request of the first repository, `owner/repo#N` for another's
 */
export function fileOverlapReason(myFiles: string[], otherPrFiles: OtherPr[], { rowNumber, blockersOf, adoptedBranch }: OverlapOptions = {}): OverlapVerdict {
  const mine = new Set(myFiles.filter((p) => !isExcludedFromOverlap(splitRegionEntry(p).path)));
  const emptyOtherPrs: (number | string)[] = [];
  if (mine.size === 0) return { reason: null, emptyOtherPrs };
  const reason = firstOverlapRefusal(otherPrFiles, mine, { rowNumber: rowNumber ?? null, blockersOf, adoptedBranch: adoptedBranch ?? null, emptyOtherPrs });
  return reason === null ? { reason, emptyOtherPrs } : { emptyOtherPrs, reason };
}

/**
 * THE OTHER HALF OF B4: A ROW'S REGION AGAINST THE REGIONS OF THE ROWS ALREADY CLAIMED.
 *
 * `fileOverlapReason` compares a Region with open pull requests' files and with nothing else, so a row that is claimed and has no pull request yet holds no file at all, and the window is the whole of the work between claim and first push. The comparison is derived each time and written nowhere, so there is no label or edge to remove.
 *
 * A claimed row whose own open pull request declares `Closes #<row>` is counted once, by that pull request's files, so this function skips the row rather than naming it twice. A PR that declares `Closes: none` closes no row, so its row is still counted here. The asking row itself, changesets, and a row whose `blockedBy` edge names the asker or is named by it are excluded, as for pull requests.
 *
 * `blockersOf` answers `null` for a row it cannot place, and `null` reads as not excluded, so the refusal stands.
 *
 * @param myFiles this row's declared Region entries, as written
 * @param claimedRows the other rows that are `in-progress`, each with its Region entries
 * @param given what is known of the asking row and the open pull requests
 * @param given.rowNumber the number of the row asking, or `null`
 * @param given.blockersOf the rows blocking a given row, or `null` for a row it cannot place
 * @param given.openPrs the open pull requests `fileOverlapReason` was given
 * @returns the refusal, or `null` when no claimed row shares a file
 */
export function claimedRegionOverlapReason(myFiles: string[], claimedRows: ClaimedRow[], { rowNumber, blockersOf, openPrs = [] }: ClaimedRegionOptions = {}): string | null {
  const mine = regionEntriesOf(myFiles);
  if (mine.length === 0) return null;
  const countedByPr = new Set(openPrs.flatMap(closedRowsOf));
  return firstClaimedOverlap(claimedRows, mine, { rowNumber: rowNumber ?? null, countedByPr, blockersOf });
}
