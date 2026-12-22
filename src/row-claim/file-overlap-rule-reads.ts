/**
 * Split out of `src/row-claim/file-overlap-rule.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: NO_CODE_LEFT_LABEL, closedRowsOf, isChangeset, isHeldPrWaitingOn, isOwnPrOf, lookupBlockersOf, pagedPrFiles. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { REPO } from "../project-identity.ts";
import { gh } from "../merge-guard/lookups.ts";
import { rows } from "../plugins/rows.ts";
import { isAcceptancePath } from "../acceptance-file.ts";
import { lookupBlockedByEdge } from "./blocked-by-edge-rule.ts";

// ADR 0044: and each pull request's own `.acceptance/` file, for the same reason -- a shared directory is no shared change.
export const isChangeset: (path: string) => boolean = (path): boolean => path.startsWith(".changeset/") || isAcceptancePath(path);

/**
 * #2493: is this overlapping PR HELD AND WAITING ON THE ASKING ROW -- so it cannot merge first, and B4's
 * "sequence with that PR's author" would name somebody who is waiting on you?
 *
 * BOTH FACTS, NEVER ONE (`ceo`, #2400 section 2): (a) a `hold:` label, so `deliberateRefusals` will not let
 * it merge, AND (b) every row it closes is `blockedBy` the asking row, the edge being the data GitHub already
 * has and the thing `blocker-cleared` wakes the holder on. An unheld PR on the same file is a real collision.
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
 * @param other the overlapping pull request whose hold and closes are read
 * @param other.held whether it carries a `hold:` label, so `deliberateRefusals` will not let it merge
 * @param other.closes the rows its body declares it closes
 * @param other.blockersOf the rows blocking a given row, or `null`
 */
export function isHeldPrWaitingOn(other: { held?: boolean; closes?: number[] | number | null; blockersOf?: (row: number) => number[] | null; }, rowNumber: number | null | undefined, blockersOf: ((row: number) => number[] | null) | undefined): boolean {
  const resolve = blockersOf ?? other.blockersOf;
  if (other.held !== true || !Number.isInteger(rowNumber) || typeof resolve !== "function") return false;
  const closed = closedRowsOf(other);
  if (closed.length === 0) return false;
  return closed.every((row) => resolve(row)?.includes(Number(rowNumber)) === true);
}

/**
 * The rows a listed PR declares it closes. `closes` is a LIST because a PR may declare several rows; a
 * caller holding one may write it bare, which is how the hand-run fixtures and Open-checks in the rows
 * themselves are written.
 */
export function closedRowsOf(other: { closes?: number[] | number | null; }): number[] {
  if (Array.isArray(other.closes)) return other.closes;
  return Number.isInteger(other.closes) ? [Number(other.closes)] : [];
}

/**
 * #2101: is this open PR the row's OWN work? A declaration says so, and only about a row we were
 * actually told the number of -- an absent `rowNumber` excludes nothing, which is what keeps every caller
 * that does not know its row (and every existing test) refusing exactly as it did.
 *
 * #2769: OR its head branch is the one `--adopt` is re-stamping (`adoptedBranch`), which a `Closes: none` split PR needs because it
 * declares no row at all. Absent `adoptedBranch` excludes nothing, and a PR of another repository is never matched: a branch NAME
 * is not unique across repositories.
 */
export function isOwnPrOf(other: { number: number; closes?: number[] | number | null; branch?: string; repo?: string; }, rowNumber: number | null | undefined, adoptedBranch?: string | null | undefined): boolean {
  const isAdoptedBranch = typeof adoptedBranch === "string" && adoptedBranch !== "" && other.repo === undefined && other.branch === adoptedBranch;
  if (isAdoptedBranch) return true;
  if (!Number.isInteger(rowNumber)) return false;
  return closedRowsOf(other).includes(Number(rowNumber));
}

/**
 * THE LABEL THAT SAYS "I HOLD NO FILES" -- #3541. A holder sets it on its claimed row when no code is left to write (or `ceo` /
 * `product-manager` set it on the holder's word), and removes it if code turns out to remain. {@link claimedRegionsOf} drops a row
 * carrying it, and the shelving reason names it, from this one constant.
 *
 * THE INCIDENT, SO THE NEXT READER DOES NOT WIDEN THE RULE: `worker-3418` claimed #3418 at 18:57:29Z and said "No code is left to
 * write" at 19:01:21Z; nothing the gate reads carried that, so the row went on reserving its Region -- `package.json`, named in the
 * narrowing paragraph to say the row no longer edited it -- for another 63 minutes, until `ceo` rewrote the body at 20:00:34Z. #3509
 * was shelved on it fifteen ticks running, and the rows chained behind #3509 waited behind that.
 *
 * WHAT THE LABEL TRADES AWAY: it is the holder's own word and nothing checks it. A holder that labels a row and then edits the file
 * reproduces, for that window, the state before #3475 (two rows on one file), and the pull-request half of B4 catches it when the
 * first push is made -- the same trade #3475 made in the other direction. It drops ONLY the claimed-row reservation: an open pull
 * request declaring `Closes #<row>` is compared by its files as ever, labelled or not.
 */
export const NO_CODE_LEFT_LABEL = "no-code-left";

/**
 * #1419: EVERY FILE OF ONE PR, THROUGH REST's PAGES. A failure here keeps the short list and says so: letting it throw
 * would make `lookup` return null for the whole read, and a null read skips B4 entirely -- the defect this row fixes,
 * arriving by a different door. The short list then reaches the rule, which refuses it as not comparable.
 */
export function pagedPrFiles(number: number, listed: string[], { run, log, repo }: { run: (args: string[]) => string; log: (line: string) => void; repo: string; }): string[] {
  try {
    return rows().pullFilePathsOf({ repo, number, run });
  } catch (error) {
    log(`row-claim: could not page #${number}'s files past ${listed.length} (${(error as Error).message}) `
      + "-- B4 will refuse it as not comparable (#1419).");
    return listed;
  }
}

/**
 * #2493: THE ROWS BLOCKING A GIVEN ROW, read from GitHub's own `blockedBy` edge, for a caller that holds no
 * rows of its own (the claim, `check`, the spawn filter, all of which reach it through `lookupOpenPrFiles`). One
 * `gh issue view` per call, and `fileOverlapReason` makes a call only for a held PR that overlaps. `null` on a
 * failed lookup, which the rule reads as "not excluded". The gate does not use this: it already holds `blockedBy`
 * for every open row.
 *
 * #2617: `repo` is the TRACKER whose rows are asked about (default the first).
 */
export function lookupBlockersOf({ run = gh, repo = REPO }: { run?: typeof gh; repo?: string; } = {}): (row: number) => number[] | null {
  return (row) => {
    const read = lookupBlockedByEdge(row, { run, repo });
    return read === null ? null : (read.blockedBy?.nodes ?? []).map((n) => Number(n.number));
  };
}
