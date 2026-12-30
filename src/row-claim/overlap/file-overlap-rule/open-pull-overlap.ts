/**
 * One open pull request compared with a row's Region entries: the row's own, one that cannot be compared, one that shares a file, one held and waiting on the asker.
 */

import { regionCoversIn } from "../../../region-paths/region-entries.ts";
import type { BlockersOf } from "../open-pr-file-reads.types.ts";
import { isExcludedFromOverlap } from "./compared-paths.ts";
import type { Asking, ClosedRowsFacts, HeldPrFacts, IncomparablePr, NamedPr, OtherPr, OwnPrFacts } from "./open-pull-overlap.types.ts";

/**
 * The first refusal among the open pull requests, or null when none of them refuses the claim.
 *
 * @param otherPrFiles every other open PR, as `fileOverlapReason` was given them
 * @param mine the row's own Region entries, with changesets and root manifests excluded
 * @param asking whose claim it is, and where the open pull requests with no changed file are noted
 */
export function firstOverlapRefusal(otherPrFiles: OtherPr[], mine: Set<string>, asking: Asking): string | null {
  for (const other of otherPrFiles) {
    const reason = otherPrRefusal(other, mine, asking);
    if (reason !== null) return reason;
  }
  return null;
}

/** An open pull request as B4 compares it. */
/**
 * Why `other` refuses the claim of the Region entries `mine`, or null. `asking` says whose claim it is.
 * A row's own pull request is excluded before the comparability check, so a truncated list of it is not refused as not comparable: there is nothing to compare either way.
 * A list that still does not match its count is refused as not comparable, never read as no overlap, since `gh pr list` caps each list at 100 without saying so.
 * A PR whose own count is 0 is a note, never a refusal, since a merged head reads as an empty diff and a stale reading must not block every other claim; a complete list that is all changesets cannot collide and is no note.
 *
 * @param other the open pull request being compared
 * @param mine the row's own Region entries, with changesets and root manifests excluded
 * @param asking whose claim it is, and where the open pull requests with no changed file are noted
 */
function otherPrRefusal(other: OtherPr, mine: Set<string>, asking: Asking): string | null {
  if (isOwnPrOf(other, asking.rowNumber, asking.adoptedBranch)) return null;
  if (!Number.isSafeInteger(other.changedFiles) || other.files.length !== other.changedFiles) return notComparableReason(other);
  if (other.changedFiles !== 0) return sharedFilesReason(other, mine, asking);
  asking.emptyOtherPrs.push(other.repo === undefined ? other.number : `${other.repo}#${other.number}`);
  return null;
}

/**
 * The refusal for the files `other` touches that `mine` covers, or null when there are none or `other` is held and waits on the asking row, which `rowNumber` and `blockersOf` say.
 * The overlap is known before a held PR's `blockedBy` is read, so that read happens only for a held PR that actually collides.
 *
 * @param other the open pull request being compared
 * @param mine the row's own Region entries
 * @param given what is known of the asking row
 * @param given.rowNumber the number of the row asking
 * @param given.blockersOf the rows blocking a given row, or `null` when the lookup failed
 */
function sharedFilesReason(other: OtherPr, mine: Set<string>, { rowNumber, blockersOf }: Asking): string | null {
  const theirs = other.files.filter((p) => !isExcludedFromOverlap(p));
  const overlap = theirs.filter((p) => [...mine].some((entry) => regionCoversIn(entry, other.repoKey ?? "", p)));
  if (overlap.length === 0 || isHeldPrWaitingOn(other, rowNumber, blockersOf)) return null;
  return `overlaps ${prName(other)}, which already touches: ${overlap.join(", ")}. B4: no two open `
    + "pull requests touch the same file -- sequence with that PR's author, or narrow this row's "
    + "region to what does not overlap.";
}

/**
 * Is this overlapping PR HELD AND WAITING ON THE ASKING ROW -- so it cannot merge first, and B4's
 * "sequence with that PR's author" would name somebody who is waiting on you?
 *
 * BOTH FACTS, NEVER ONE (`ceo`'s ruling): (a) a `hold:` label, so `deliberateRefusals` will not let
 * it merge, AND (b) every row it closes is `blockedBy` the asking row, the edge being the data GitHub already
 * has and the thing `blocker-cleared` wakes the holder on. An unheld PR on the same file is a real collision.
 * Either fact alone is a hole: a held PR with no edge may merge when the hold lifts, and an edge with no hold is a PR that may merge first.
 *
 * `every` IS VACUOUSLY TRUE OF AN EMPTY LIST, and a held PR declaring `Closes: none` closes nothing and so
 * waits on nothing: the empty case is refused HERE, by name, rather than left to fall out of `every`.
 * `blockersOf` answers `null` when the lookup failed, and a failed lookup reads as NOT excluded -- the
 * refusal stands -- because the exclusion is the one thing here that lets a claim through.
 *
 * WHO ANSWERS "WHAT BLOCKS THAT ROW": the caller's `blockersOf` option (the gate, from the rows it already read), else
 * the PR's own `blockersOf` (a held PR out of `lookupOpenPrFiles` carries a lazy one over the same `run`, so the claim,
 * `check` and the spawn filter get the exclusion without each having to be edited to ask for it).
 *
 *
 *
 * The gate reads the same two facts, in `blockedOnOpenPr` (`work-gate.ts`).
 *
 * @param other the overlapping pull request whose hold and closes are read
 * @param other.held whether it carries a `hold:` label, so `deliberateRefusals` will not let it merge
 * @param other.closes the rows its body declares it closes
 * @param other.blockersOf the rows blocking a given row, or `null`
 * @param rowNumber the number of the row asking
 * @param blockersOf the caller's lookup of the rows blocking a given row, or `undefined`
 */
function isHeldPrWaitingOn(other: HeldPrFacts, rowNumber: number | null, blockersOf: BlockersOf | undefined = other.blockersOf): boolean {
  if (typeof blockersOf !== "function" || other.held !== true || !Number.isSafeInteger(rowNumber)) return false;
  const closed = closedRowsOf(other);
  if (closed.length === 0) return false;
  return closed.every((row) => blockersOf(row)?.includes(Number(rowNumber)) === true);
}

/**
 * The rows a listed PR declares it closes. `closes` is a LIST because a PR may declare several rows; a
 * caller holding one may write it bare, which is how the hand-run fixtures and Open-checks in the rows
 * themselves are written.
 *
 * @param other the pull request
 * @param other.closes the rows the pull request declares it closes
 */
export function closedRowsOf(other: ClosedRowsFacts): number[] {
  if (Array.isArray(other.closes)) return other.closes;
  return Number.isSafeInteger(other.closes) ? [Number(other.closes)] : [];
}

/**
 * Is this open PR the row's OWN work? A declaration says so, and only about a row we were actually told the number of: an absent `rowNumber` excludes nothing, which keeps every caller that does not know its row refusing exactly as it did.
 * The exclusion is by declaration, never by guess: a PR that declares nothing, or another row, still collides, since B4 is unconditional about two sessions touching one file.
 * An adopted branch also counts, which a `Closes: none` split PR needs because it declares no row at all; a fresh claim creates its branch, so no open PR can hold it, and a PR of another repository is never matched, since a branch name is not unique across repositories.
 *
 * @param other the open pull request
 * @param other.number the pull request's number
 * @param other.closes the rows it declares it closes
 * @param other.branch its head branch
 * @param other.repo its repository, when it is not the first
 * @param rowNumber the number of the row asking, if known
 * @param adoptedBranch the branch of the tree `--adopt` is resuming, if any
 */
function isOwnPrOf(other: OwnPrFacts, rowNumber: number | null, adoptedBranch: string | null): boolean {
  const isAdoptedBranch = typeof adoptedBranch === "string" && adoptedBranch !== "" && other.repo === undefined && other.branch === adoptedBranch;
  if (isAdoptedBranch) return true;
  if (!Number.isSafeInteger(rowNumber)) return false;
  return closedRowsOf(other).includes(Number(rowNumber));
}

/**
 * A PULL REQUEST'S NAME IN A REFUSAL -- `#7` for the first repository's, which is what every refusal has always said, and
 * `#7 in owner/repo` for another's, because two repositories both have a #7 and a bare number would name either.
 *
 * @param pr the pull request
 * @param pr.number the pull request's number
 * @param pr.repo its repository, when it is not the first
 */
function prName(pr: NamedPr): string {
  return pr.repo === undefined ? `#${pr.number}` : `#${pr.number} in ${pr.repo}`;
}

/**
 * WHY A PR CANNOT BE COMPARED, IN NUMBERS. A reader must be able to check both against GitHub.
 *
 * @param other the pull request that cannot be compared
 * @param other.number the pull request's number
 * @param other.files the files its list holds
 * @param other.changedFiles the count GitHub reports for it
 * @param other.repo its repository, when it is not the first
 */
function notComparableReason(other: IncomparablePr): string {
  const count = Number.isSafeInteger(other.changedFiles) ? `its ${other.changedFiles} changed files` : "no changed-file count";
  return `cannot compare with ${prName(other)}: its file list came back with ${other.files.length} of ${count}, so B4 `
    + "cannot say whether this row overlaps it and refuses rather than reading \"no overlap\" (#1419). Retry once that "
    + "PR's list reads complete, or sequence with its author.";
}
