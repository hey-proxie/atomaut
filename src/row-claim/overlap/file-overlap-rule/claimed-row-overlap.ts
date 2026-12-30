/**
 * One row already claimed compared with a row's Region entries, and the refusal that names it.
 */

import { CLAIM_LABEL } from "../../../claims/claim-labels.ts";
import { regionCovers, splitRegionEntry } from "../../../region-paths/region-entries.ts";
import type { BlockersOf } from "../open-pr-file-reads.types.ts";
import type { ClaimedOverlapGiven, ClaimedRow } from "./claimed-row-overlap.types.ts";
import { regionEntriesOf } from "./compared-paths.ts";
import { NO_CODE_LEFT_LABEL } from "./region-reads.ts";

/**
 * The refusal naming the first claimed row that competes for an entry of `mine`, or null when no claimed row does.
 *
 * @param claimedRows the other rows that are `in-progress`, each with its Region entries
 * @param mine the asking row's Region entries
 * @param given what is known of the asking row
 * @param given.rowNumber the number of the row asking, or `null`
 * @param given.countedByPr the rows already counted once by their own pull request
 * @param given.blockersOf the rows blocking a given row, or `null` when it cannot say
 */
export function firstClaimedOverlap(claimedRows: ClaimedRow[], mine: string[], given: ClaimedOverlapGiven): string | null {
  for (const claimed of claimedRows) {
    const shared = competingEntries(claimed, mine, given);
    if (shared.length > 0) return claimedOverlapRefusal(claimed.number, shared);
  }
  return null;
}

/**
 * The entries of `mine` that the row `claimed` competes for: none for the asking row (`rowNumber`), one `countedByPr` already, or one that `blockersOf` joins to the asker.
 *
 * @param claimed the claimed row, with its Region entries
 * @param claimed.number the claimed row's number
 * @param claimed.files the claimed row's Region entries
 * @param mine the asking row's Region entries
 * @param given what is known of the asking row
 * @param given.rowNumber the number of the row asking, or `null`
 * @param given.countedByPr the rows already counted once by their own pull request
 * @param given.blockersOf the rows blocking a given row, or `null` when it cannot say
 */
function competingEntries(claimed: ClaimedRow, mine: string[], { rowNumber, countedByPr, blockersOf }: ClaimedOverlapGiven): string[] {
  if (claimed.number === rowNumber || countedByPr.has(claimed.number)) return [];
  const shared = sharedRegionEntries(mine, regionEntriesOf(claimed.files));
  return shared.length === 0 || areBlockedOnEachOther(rowNumber, claimed.number, blockersOf) ? [] : shared;
}

/**
 * The refusal naming the claimed row `number` and the `shared` entries it declares.
 *
 * @param number the claimed row's number
 * @param shared the Region entries the claimed row shares with the asking row
 */
function claimedOverlapRefusal(number: number, shared: string[]): string {
  return `overlaps the Region of #${number}, a row already claimed (\`${CLAIM_LABEL}\`) that has no open pull request `
    + `declaring \`Closes #${number}\` yet, and which declares: ${shared.join(", ")}. B4: no two rows are worked on the same `
    + "file at once -- this row waits until that row closes or is released (the gate offers it again by itself), or stack it "
    + `on that row's branch with its author. If that row holds no code, its holder labels it \`${NO_CODE_LEFT_LABEL}\` and the gate `
    + "offers this row on the next tick.";
}

/**
 * The entries of `mine` and `theirs` that meet: same repository key, and one path equal to or covering the other. The MORE SPECIFIC
 * of the two is named, as written, so a directory against a file names the file.
 *
 * @param mine the asking row's Region entries
 * @param theirs the other row's Region entries
 */
function sharedRegionEntries(mine: string[], theirs: string[]): string[] {
  const met = mine.flatMap((mineEntry) => theirs.map((theirsEntry) => moreSpecificOf(mineEntry, theirsEntry)));
  return [...new Set(met.filter((entry): entry is string => entry !== null))];
}

/**
 * Of `mineEntry` and `theirsEntry`, the one the other covers, or null when they do not meet.
 *
 * @param mineEntry an entry of the asking row
 * @param theirsEntry an entry of the other row
 */
function moreSpecificOf(mineEntry: string, theirsEntry: string): string | null {
  const [mineRegion, theirsRegion] = [splitRegionEntry(mineEntry), splitRegionEntry(theirsEntry)];
  if (mineRegion.key !== theirsRegion.key) return null;
  if (regionCovers(mineRegion.path, theirsRegion.path)) return theirsEntry;
  return regionCovers(theirsRegion.path, mineRegion.path) ? mineEntry : null;
}

/**
 * A `blockedBy` edge in EITHER direction between two rows: one cannot be worked first while the other waits on it, so neither is the
 * other's competitor. `null` from `blockersOf` is "cannot say" and excludes nothing.
 *
 * @param asker the asking row's number, or `null`
 * @param claimed the claimed row's number
 * @param blockersOf the rows blocking a given row, or `null` when it cannot say
 */
function areBlockedOnEachOther(asker: number | null, claimed: number, blockersOf: BlockersOf | undefined): boolean {
  if (typeof blockersOf !== "function" || !Number.isSafeInteger(asker)) return false;
  return blockersOf(claimed)?.includes(Number(asker)) === true || blockersOf(Number(asker))?.includes(claimed) === true;
}
