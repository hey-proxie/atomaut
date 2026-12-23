#!/usr/bin/env node
import { REPO } from "../project-identity.ts";
import { homeProjectDeclaration } from "../project-config.ts";
import { extractClosesDeclaration, closesReferences } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { gh, lookup } from "../merge-guard/lookups.ts";
import { rows } from "../plugins/rows.ts";
import { holdersOf } from "../pr-hold-state.ts";
import { declaredRegionFiles, extractRegionSection, regionCovers, regionCoversIn, splitRegionEntry } from "../region-paths.ts";
import { CLAIM_LABEL } from "../claims/claim-labels.ts";
import type { OpenPullFiles } from "../plugins/contracts/code-host-rows-facts.ts";
import { readClaimedRows } from "../ticket-port/rows-by-label.ts";
import { isAcceptancePath } from "../acceptance-file.ts";
import { lookupBlockedByEdge } from "./blocked-by-edge-rule.ts";
import { attempt } from "../lib/attempt.ts";

/**
 * Changesets are excluded on both sides: two PRs each adding their own changeset do not collide, so treating them as a collision would block a dependency bump behind an unrelated script addition.
 * ADR 0044 excludes each pull request's own `.acceptance/` file for the same reason: a shared directory is no shared change.
 *
 * @param path the repo-relative path
 */
const isChangeset: (path: string) => boolean = (path): boolean => path.startsWith(".changeset/") || isAcceptancePath(path);

/**
 * THE SHARED MANIFESTS AT A REPOSITORY'S ROOT, named once. Nearly every row edits one of them, and two pull requests
 * that each edit a different line merge cleanly while two that edit the same line conflict where the merge queue says so -- the
 * changeset's case one level up. A row whose Region is only manifests still has a Region, so it is not the empty-Region refusal.
 * ROOT ONLY: `packages/x/package.json` is another package's file and still collides ({@link isSharedManifest}).
 */
const SHARED_MANIFESTS: ReadonlySet<string> = new Set(["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"]);

/**
 * A repo-relative path that is a shared manifest at the ROOT of its repository (the key of a `<key>:` entry already stripped).
 *
 * @param path the repo-relative path
 */
const isSharedManifest = (path: string): boolean => SHARED_MANIFESTS.has(path);

/**
 * What B4 does not compare, on every side: a changeset or acceptance file, or a root shared manifest.
 *
 * @param path the repo-relative path
 */
const isExcludedFromOverlap = (path: string): boolean => isChangeset(path) || isSharedManifest(path);

/** The tracker the project's own rows live in: the first entry, which the empty key names (ADR 0040, decision 2). */
const primaryTrackerRepo = () => homeProjectDeclaration().tracker[0].repo;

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
export function fileOverlapReason(myFiles: string[], otherPrFiles: {
        number: number; files: string[]; changedFiles: number; closes?: number[] | number | null;
        held?: boolean; blockersOf?: (row: number) => number[] | null; repo?: string; repoKey?: string; branch?: string;
    }[], { rowNumber = null, blockersOf, adoptedBranch = null }: { rowNumber?: number | null; blockersOf?: (row: number) => number[] | null; adoptedBranch?: string | null; } = {}): { reason: string | null; emptyOtherPrs: (number | string)[]; } {
  const mine = new Set(myFiles.filter((p) => !isExcludedFromOverlap(splitRegionEntry(p).path)));
  const emptyOtherPrs: (number | string)[] = [];
  if (mine.size === 0) return { reason: null, emptyOtherPrs };

  for (const other of otherPrFiles) {
    const reason = otherPrRefusal(other, mine, { rowNumber, blockersOf, adoptedBranch, emptyOtherPrs });
    if (reason !== null) return { emptyOtherPrs, reason };
  }
  return { reason: null, emptyOtherPrs };
}

/** An open pull request as B4 compares it. */
type OtherPr = Parameters<typeof fileOverlapReason>[1][number];

/** What is known of the row asking, and where a pull request with no changed file is noted. */
type Asking = { rowNumber: number | null; blockersOf?: (row: number) => number[] | null; adoptedBranch: string | null; emptyOtherPrs: (number | string)[]; };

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
  if (!Number.isInteger(other.changedFiles) || other.files.length !== other.changedFiles) return notComparableReason(other);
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
function isHeldPrWaitingOn(other: { held?: boolean; closes?: number[] | number | null; blockersOf?: (row: number) => number[] | null; }, rowNumber: number | null | undefined, blockersOf: ((row: number) => number[] | null) | undefined): boolean {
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
 *
 * @param other the pull request
 * @param other.closes the rows the pull request declares it closes
 */
function closedRowsOf(other: { closes?: number[] | number | null; }): number[] {
  if (Array.isArray(other.closes)) return other.closes;
  return Number.isInteger(other.closes) ? [Number(other.closes)] : [];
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
function isOwnPrOf(other: { number: number; closes?: number[] | number | null; branch?: string; repo?: string; }, rowNumber: number | null | undefined, adoptedBranch?: string | null | undefined): boolean {
  const isAdoptedBranch = typeof adoptedBranch === "string" && adoptedBranch !== "" && other.repo === undefined && other.branch === adoptedBranch;
  if (isAdoptedBranch) return true;
  if (!Number.isInteger(rowNumber)) return false;
  return closedRowsOf(other).includes(Number(rowNumber));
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
export function claimedRegionOverlapReason(myFiles: string[], claimedRows: { number: number; files: string[]; }[], { rowNumber = null, blockersOf, openPrs = [] }: {
    rowNumber?: number | null; blockersOf?: (row: number) => number[] | null;
    openPrs?: { closes?: number[] | number | null; }[];
} = {}): string | null {
  const mine = regionEntriesOf(myFiles);
  if (mine.length === 0) return null;
  const countedByPr = new Set(openPrs.flatMap(closedRowsOf));
  for (const claimed of claimedRows) {
    const shared = competingEntries(claimed, mine, { rowNumber, countedByPr, blockersOf });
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
function competingEntries(claimed: { number: number; files: string[]; }, mine: string[], { rowNumber, countedByPr, blockersOf }: { rowNumber: number | null; countedByPr: Set<number>; blockersOf?: (row: number) => number[] | null; }): string[] {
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
 * The Region entries that count for B4: all of them but changesets and root shared manifests, which the merge queue settles.
 *
 * @param entries the Region entries, as written
 */
const regionEntriesOf = (entries: string[]): string[] => entries.filter((entry) => !isExcludedFromOverlap(splitRegionEntry(entry).path));

/**
 * The entries of `mine` and `theirs` that meet: same repository key, and one path equal to or covering the other. The MORE SPECIFIC
 * of the two is named, as written, so a directory against a file names the file.
 *
 * @param mine the asking row's Region entries
 * @param theirs the other row's Region entries
 */
function sharedRegionEntries(mine: string[], theirs: string[]): string[] {
  const shared = new Set<string>();
  for (const mineEntry of mine) {
    theirs.forEach((theirsEntry) => {
      const met = moreSpecificOf(mineEntry, theirsEntry);
      if (met !== null) shared.add(met);
    });
  }
  return [...shared];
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
function areBlockedOnEachOther(asker: number | null, claimed: number, blockersOf: ((row: number) => number[] | null) | undefined): boolean {
  if (typeof blockersOf !== "function" || !Number.isInteger(asker)) return false;
  return blockersOf(claimed)?.includes(Number(asker)) === true || blockersOf(Number(asker))?.includes(claimed) === true;
}

/**
 * THE LABEL THAT SAYS "I HOLD NO FILES". A holder sets it on its claimed row when no code is left to write (or `ceo` / `product-manager` set it on the holder's word), and removes it if code turns out to remain. {@link claimedRegionsOf} drops a row carrying it, and the shelving reason names it, from this one constant.
 *
 * It is the holder's own word and nothing checks it, so a holder that labels a row and then edits the file reproduces, for that window, the state before the claimed-row reservation; the pull-request half of B4 catches it at the first push. It drops only the claimed-row reservation: an open pull request declaring `Closes #<row>` is compared by its files as ever, labelled or not.
 */
export const NO_CODE_LEFT_LABEL = "no-code-left";

const hasLabel = (row: any, name: string) => (row?.labels ?? []).some((label: any) => String(label?.name ?? label) === name);

const FENCE_LINE = /^\s*(?:```|~~~)/;

/**
 * THE CLAIM'S READ OF WHO HOLDS WHAT -- the tracker's open `in-progress` rows, bodies and `blockedBy` edges included. `null` on a
 * failed read, which is INCONCLUSIVE and NEVER "nobody holds a file": the caller refuses on it, because a comparison that cannot be made
 * must not pass as a comparison that found nothing.
 *
 * It reads the connection through {@link readClaimedRows} rather than `gh issue list --label in-progress`, which `gh` sends as a GraphQL search whose allowance can run out.
 *
 * @param given the read's seams: the runner, the tracker and the root files
 * @param given.run the `gh` runner the rows are read through
 * @param given.repo the tracker whose rows are listed
 * @param given.rootFiles the tree's root files root-level Region entries are anchored to, defaulting to `origin/main`'s
 */
export function lookupClaimedRegions({ run = gh, repo = REPO, rootFiles }: { run?: (args: string[]) => string; repo?: string; rootFiles?: Set<string>; } = {}): { number: number; files: string[]; blockedBy: number[]; }[] | null {
  return lookup(() => claimedRegionsOf(readClaimedRows({ run, repo }), rootFiles === undefined ? undefined : { rootFiles }));
}

/**
 * THE OTHER ROWS THAT ARE CLAIMED, in the shape {@link claimedRegionOverlapReason} reads, from open rows that carry `in-progress`
 * and a body -- the gate's `openRows` (which already carry `labels`, `body` and `blockedBy`), so the gate makes no call of its own for
 * this. A row whose body has no Region section declares no file and is dropped: it can collide with nothing.
 *
 * A row labelled {@link NO_CODE_LEFT_LABEL} holds no file and is dropped too, and a row's Region is read by its fence
 * ({@link claimedRegionFiles}). The label is read from the same list, so it costs no call.
 *
 * @param rows `null`/absent is "not read", and yields `null` -- NEVER `[]`, which would say nobody holds a file
 * @param options passed to `declaredRegionFiles`, so a test can name its own tree
 * @param options.rootFiles the tree's root files root-level Region entries are anchored to
 */
export function claimedRegionsOf(rows: any[] | null | undefined, options?: { rootFiles?: Set<string>; }): { number: number; files: string[]; blockedBy: number[]; }[] | null {
  if (!Array.isArray(rows)) return null;
  return rows
    .filter((row) => hasLabel(row, CLAIM_LABEL) && !hasLabel(row, NO_CODE_LEFT_LABEL))
    .flatMap((row) => {
      const files = claimedRegionFiles(String(row?.body ?? ""), options) ?? [];
      const blockedBy = (row?.blockedBy?.nodes ?? []).map((n: any) => Number(n.number));
      return files.length === 0 ? [] : [{ number: Number(row.number), files, blockedBy }];
    });
}

/**
 * A CLAIMED ROW'S REGION, WHERE THE FENCE IS THE DECLARATION. A Region section that holds a fenced block declares what is
 * inside the fence and nothing around it: the prose beside a fence is where a row says what it does NOT edit, and the Region reader
 * declares a root-level file named anywhere in the section, so prose naming a file reserved it. A section
 * with no fence is read as `declaredRegionFiles` reads it, prose included. Only the claimed-row reservation reads this way: a row's
 * OWN Region (the asking side) is read as today, so a row that names a path in prose still asks for it.
 *
 * Reads the fence out of `extractRegionSection`'s text and hands the fenced lines back to `declaredRegionFiles` under a heading, so
 * the path grammar is the one grammar and the two cannot disagree about what a fenced line declares.
 *
 * @param body the claimed row's issue body
 * @param options passed to `declaredRegionFiles`
 * @param options.rootFiles the tree's root files root-level Region entries are anchored to
 * @returns `null` for a body with no Region section, as `declaredRegionFiles`
 */
function claimedRegionFiles(body: string, options?: { rootFiles?: Set<string>; }): string[] | null {
  const fenced = fencedLinesOf(extractRegionSection(body) ?? "");
  return declaredRegionFiles(fenced === null ? body : `## Region\n${fenced.join("\n")}`, options);
}

/**
 * The lines of every fenced block in `section`, fences included, or `null` when it holds none.
 *
 * @param section the Region section's text
 */
function fencedLinesOf(section: string): string[] | null {
  let inFence = false;
  const kept = section.split(/\r\n|\r|\n/).filter((line) => {
    const isFence = FENCE_LINE.test(line);
    if (isFence) inFence = !inFence;
    return isFence || inFence;
  });
  return kept.length === 0 ? null : kept;
}

/**
 * A PULL REQUEST'S NAME IN A REFUSAL -- `#7` for the first repository's, which is what every refusal has always said, and
 * `#7 in owner/repo` for another's, because two repositories both have a #7 and a bare number would name either.
 *
 * @param pr the pull request
 * @param pr.number the pull request's number
 * @param pr.repo its repository, when it is not the first
 */
function prName(pr: { number: number; repo?: string; }): string {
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
function notComparableReason(other: { number: number; files: string[]; changedFiles: number; repo?: string; }): string {
  const count = Number.isInteger(other.changedFiles) ? `its ${other.changedFiles} changed files` : "no changed-file count";
  return `cannot compare with ${prName(other)}: its file list came back with ${other.files.length} of ${count}, so B4 `
    + "cannot say whether this row overlaps it and refuses rather than reading \"no overlap\" (#1419). Retry once that "
    + "PR's list reads complete, or sequence with its author.";
}

/**
 * This row's own declared files, read from its issue body's `## Region` section: what this row
 * DECLARES it will change, never every path its prose merely mentions (a worked example, a fixture, a
 * quote of someone else's file). `null` on a failed lookup OR a body with no Region section at all -- the
 * caller (`sessionEligibilityReason`) already treats a `null` result as "cannot ask" and skips the
 * overlap check rather than refusing, so a genuinely Region-less row is never blocked over a comparison
 * it cannot make. `[]` for a Region section that names no source path (prose only) -- a real, comparable
 * answer, distinct from having nothing to read at all. A standalone directory line is a prefix.
 *
 * The row is read from `repo`, the TRACKER it lives in (default the first), and its entries may carry a repository prefix
 * (`nvda-worker:src/x.ts`) -- returned as written, for `fileOverlapReason` to place. One `gh` call, whatever the repositories.
 *
 * A ROW LABELLED {@link NO_CODE_LEFT_LABEL} ASKS FOR NO FILE, whatever its Region still names, because the asking side read the body alone and refused a reopened verify-only row against files its finished build had edited. The labels ride the same `gh issue view` as the body (`bodyAndLabelsOf`), so the claim still makes one call, and `[]` is a real "no files", never `null`, which would say the question could not be asked.
 *
 * @param issueNumber the claimed row's issue number
 * @param given the read's runner and tracker
 * @param given.run the `gh` runner
 * @param given.repo the tracker whose row is read
 */
export function lookupMyRegionFiles(issueNumber: number, { run = gh, repo = REPO }: { run?: (args: string[]) => string; repo?: string; } = {}): string[] | null {
  return lookup(() => {
    const parsed = rows().bodyAndLabelsOf({ repo, number: issueNumber, run });
    if (hasLabel(parsed, NO_CODE_LEFT_LABEL)) return [];
    return declaredRegionFiles(parsed.body ?? "");
  });
}

/**
 * Every OTHER open PR and its changed files, in ONE bulk call -- `gh pr list --json files` returns every
 * open PR's diff in a single round trip, so this never loops per PR the way a naive port of `gh pr view
 * <n> --json files` would. `null` on a failed lookup.
 *
 * The same call also reads each PR's `changedFiles`, and a list shorter than it is paged through REST, which
 * returns every file. Only a short PR costs that extra call.
 *
 * And `body`, for the same reason -- ANOTHER FIELD ON THE CALL ALREADY BEING MADE, never another call. It
 * is what tells a row's own pull request from a competitor for its files.
 *
 * A layer repository's pull requests hold files a row's Region can name, so every declared code repository is read. THAT CALL IS MADE ONCE PER DECLARED CODE REPOSITORY (`repos`, default `.agent-org/project.json`'s `code`), the first's entries
 * first. A claim's whole B4 read is therefore `1 + (repositories)` `gh` calls -- the row's own Region and one `pr list` each -- plus
 * one REST page per pull request whose list came back short and one `blockedBy` read per held pull request that overlaps. `trackerRepo` is whose rows a body's `Closes` is read against (see {@link declaredClosedRows}).
 *
 *
 * And `labels`, on that same call, for whether the PR is held.
 *
 * A HELD PR ALSO CARRIES `blockersOf`, lazy and over this same `run`, so every caller of the rule that got its PRs
 * from here can ask the one question the exclusion needs and no caller has to remember to pass it. It is CALLED only
 * for a held PR that overlaps (`fileOverlapReason`); merely carrying it costs nothing.
 *
 * And `headRefName`, on that same call, as `branch` -- what `--adopt` matches its own PR by.
 *
 * @param given the reader's runner and log, the repositories read, and the tracker
 * @param given.run the `gh` runner
 * @param given.log where a failed read is said
 * @param given.repos the repositories to read, each with its key; the first's are read first
 * @param given.trackerRepo the tracker whose rows a body's `Closes` is read against
 */
export function lookupOpenPrFiles({ run = gh, log = (line) => process.stderr.write(`${line}\n`),
  repos = homeProjectDeclaration().code, trackerRepo = primaryTrackerRepo() }: {
        run?: (args: string[]) => string; log?: (line: string) => void;
        repos?: readonly { key: string; repo: string; }[]; trackerRepo?: string;
    } = {}): {
    number: number; files: string[]; changedFiles: number; closes: number[]; held: boolean; branch?: string;
    blockersOf?: (row: number) => number[] | null;
}[] | null {
  return lookup(() => openPrsOfEach(repos, { run, log, trackerRepo }));
}

/**
 * Every repository's open pull requests, read in order, or `null` at the first repository whose read failed: the repositories after it are not read. A repository that cannot be read makes the whole read `null`, so a second repository that fails is never a quiet pass.
 * @param repos the repositories, each with its key
 * @param deps the reader, the log and the tracker repository `openPrsOf` takes
 */
function openPrsOfEach(repos: readonly { key: string; repo: string; }[], deps: Parameters<typeof openPrsOf>[1]): NonNullable<ReturnType<typeof openPrsOf>> | null {
  const [first, ...rest] = repos;
  if (first === undefined) return [];
  const prs = openPrsOf(first, deps);
  if (prs === null) return null;
  const others = openPrsOfEach(rest, deps);
  return others === null ? null : [...prs, ...others];
}

/**
 * ONE REPOSITORY'S OPEN PULL REQUESTS, in the shape `fileOverlapReason` reads. A failed read is said aloud WITH the repository
 * and is `null`, so the caller makes the whole read `null` -- INCONCLUSIVE -- and the line says which repository it was:
 * with two, "the open pull requests could not be read" no longer says which half a person should go and look at.
 * The first repository's entries keep their shape, with no `repo` or `repoKey`, so every reader written for one repository sees what it always saw. `gh pr list` caps each PR's file list at 100 without saying so, so a short list is paged through REST.
 *
 * @param given the repository's key and its `owner/repo`
 * @param given.key the repository's key, empty for the first
 * @param given.repo the repository's `owner/repo`
 * @param deps the reader, the log and the tracker repository
 * @param deps.run the `gh` runner
 * @param deps.log where a failed read is said
 * @param deps.trackerRepo the tracker whose rows a body's `Closes` is read against
 */
function openPrsOf({ key, repo }: { key: string; repo: string; }, { run, log, trackerRepo }: { run: (args: string[]) => string; log: (line: string) => void; trackerRepo: string; }) {
  const read = attempt((): OpenPullFiles[] => rows().openPullsWithFilesOf({ repo, run }));
  if (!read.ok) {
    log(`row-claim: could not read ${repo}'s open pull requests (${String((read.error as Error).message).split("\n")[0]}) `
      + "-- B4 is INCONCLUSIVE, never \"no overlap\" (#2617).");
    return null;
  }
  return read.value.map((pr) => {
    const listed = pr.files.map((f) => f.path);
    const files = listed.length < pr.changedFiles ? pagedPrFiles(pr.number, listed, { run, log, repo }) : listed;
    const held = holdersOf((pr.labels ?? []).map((label) => label.name)).length > 0;
    const entry = { number: pr.number, files, changedFiles: pr.changedFiles,
      closes: declaredClosedRows(pr.body, { prRepo: repo, trackerRepo }), held,
      ...(pr.headRefName ? { branch: pr.headRefName } : {}) };
    const located = key === "" ? entry : { ...entry, repo, repoKey: key };
    return held ? { ...located, blockersOf: lookupBlockersOf({ run, repo: trackerRepo }) } : located;
  });
}

/**
 * THE ROWS A PULL REQUEST DECLARES IT CLOSES, as numbers -- `[]` for a body that declares nothing,
 * a `Closes: none` opt-out, or a malformed one. NO SECOND PARSER: `extractClosesDeclaration` is B7's own,
 * and a divergence between what B4 excludes and what the merge gate reads is exactly the drift that would
 * let a PR be its own row here and somebody else's row there.
 *
 * ONLY THE ROWS OF `trackerRepo`. A bare `#7` names an issue of the PULL REQUEST'S OWN repository (`prRepo`) and
 * `owner/repo#7` names that repository's, so a pull request of a layer repository that says `Closes #7` closes ITS #7 -- not the
 * tracker's row 7 -- and must not be excused from a claim on that row. Both default to the project's first, so a body that names
 * no repository, read for the first repository, returns what it always did.
 *
 *
 * @param body the pull request's body, whose `Closes` declaration is read
 * @param given the repository the body is on, and the tracker whose rows are asked about
 * @param given.prRepo the repository the body is on: a bare `#7` names an issue of it
 * @param given.trackerRepo the tracker whose rows are asked about; a `Closes #7` of another repository is not its row 7
 */
export function declaredClosedRows(body: string | null | undefined, { prRepo = REPO, trackerRepo = primaryTrackerRepo() }: { prRepo?: string; trackerRepo?: string; } = {}): number[] {
  const declaration = extractClosesDeclaration(body);
  if (declaration.kind !== "closes") return [];
  return closesReferences(declaration)
    .filter((reference) => (reference.repo ?? prRepo) === trackerRepo)
    .map((reference) => reference.number);
}

/**
 * EVERY FILE OF ONE PR, THROUGH REST's PAGES. A failure here keeps the short list and says so: letting it throw
 * would make `lookup` return null for the whole read, and a null read skips B4 entirely.
 * The short list then reaches the rule, which refuses it as not comparable.
 *
 * @param number the pull request's number
 * @param listed the files the short list holds
 * @param given the reader, the log and the repository
 * @param given.run the `gh` runner
 * @param given.log where a failed page is said
 * @param given.repo the repository the pull request is in
 */
function pagedPrFiles(number: number, listed: string[], { run, log, repo }: { run: (args: string[]) => string; log: (line: string) => void; repo: string; }): string[] {
  try {
    return rows().pullFilePathsOf({ repo, number, run });
  } catch (error) {
    log(`row-claim: could not page #${number}'s files past ${listed.length} (${(error as Error).message}) `
      + "-- B4 will refuse it as not comparable (#1419).");
    return listed;
  }
}

/**
 * THE ROWS BLOCKING A GIVEN ROW, read from GitHub's own `blockedBy` edge, for a caller that holds no
 * rows of its own (the claim, `check`, the spawn filter, all of which reach it through `lookupOpenPrFiles`). One
 * `gh issue view` per call, and `fileOverlapReason` makes a call only for a held PR that overlaps. `null` on a
 * failed lookup, which the rule reads as "not excluded". The gate does not use this: it already holds `blockedBy`
 * for every open row.
 *
 * `repo` is the TRACKER whose rows are asked about (default the first).
 *
 * @param given the runner and the tracker repository
 * @param given.run the `gh` runner
 * @param given.repo the tracker whose rows are asked about
 */
export function lookupBlockersOf({ run = gh, repo = REPO }: { run?: typeof gh; repo?: string; } = {}): (row: number) => number[] | null {
  return (row) => {
    const read = lookupBlockedByEdge(row, { run, repo });
    return read === null ? null : (read.blockedBy?.nodes ?? []).map((n) => Number(n.number));
  };
}
