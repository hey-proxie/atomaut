/**
 * Which release contains a commit: one ordered history of a repository's releases, and the bisection that places a commit when that history cannot.
 */
import type { Repository, Release, Regression, Readers } from "./reading-shapes.ts";
import { startable, attempt } from "./read-budget.ts";
import { cloneReader } from "./clone-ancestry.ts";

/** what every ancestry question shares */
export type Context = Omit<Parameters<typeof firstContaining>[0], "commit" | "notBefore">;

/**
 * ANCESTRY, ASKED ONCE PER RELEASE AND NOT ONCE PER CHANGE (measured 2026-10-03: a call per merged pull request took 3m49s for one repository with 623 changes,
 * and this runs inside the work gate's tick). `base` is the OLDEST commit anyone will ask about; a release's `range` from it lists every commit in the release
 * that is not in `base`, which answers every later question about that release from memory. Sound because the merged history is linear on the default branch (a
 * change merged later descends from one merged earlier), so a release that does not contain `base` contains none of the later changes either.
 *
 * AND ONCE PER REPOSITORY WHEN THE NEWEST RELEASE'S RANGE CAN BE READ (a11ign/a11ign#3910). That range lists the commits oldest first, so it is the whole linear
 * history from `base`, and a release contains a commit exactly when it stands at or after it there. Measured 2026-10-07 for `a11ign/agent-org`: 317 releasable changes
 * and 184 releases in the window, whose one range from the oldest change to the newest release lists 863 commits, every one of the 863 in order of commit date.
 * One `compare` of ~4 s stands in for the one-per-release that no budget covers once a repository releases on every merge. A release or commit that range does not
 * list (a release cut from older history than `base`, a commit on no path to the newest release) is asked of its own range, as before.
 * The ranges are keyed by commit, because a backport and the release it was cut beside can point at one commit. A release is placed by its only parent, because a tag is often a one-commit release cut from main and never merged back.
 * @param options the repository, its readers, the oldest commit asked about, the releases and the clone reader
 * @param options.repository the repository
 * @param options.readers the readers
 * @param options.base the oldest commit anyone will ask about, or `null`
 * @param options.releases the releases, in order
 * @param options.clone the repository's clone reader
 * @returns `contains` is `null` when the range could not be read: never read as `false`. `inHistory` answers from the one ordered history alone, and is `undefined`
 *   where that history does not place the release or the commit: asking it never reads anything.
 */
export function ancestryOf({ repository, readers, base, releases, clone }: { repository: Repository; readers: Readers; base: string | null; releases: Release[]; clone: ReturnType<typeof cloneReader>; }): { contains: ContainsAnswer; inHistory: InHistoryAnswer; source: () => string; } {
  const rangeOf = rangeReaderOf({ repository, readers, base, clone });
  const history = historyOf({ releases, base, rangeOf });
  const placeOf = placerOf({ repository, readers, clone, history });
  const inHistory = (release: Release, commit: string) => inHistoryOf({ release, commit, placeOf, history });
  const contains = (release: Release, commit: string) => containsOf({ release, commit, inHistory, rangeOf, base });
  return { contains, inHistory, source: clone.source };
}

/**
 * The range from `base` to a release's commit, memoised by commit: `null` when it cannot be read.
 * @param options the repository, its readers, the oldest commit and the clone
 * @param options.repository the repository
 * @param options.readers the readers
 * @param options.base the oldest commit anyone will ask about, or `null`
 * @param options.clone the repository's clone reader
 */
function rangeReaderOf({ repository, readers, base, clone }: { repository: Repository; readers: Readers; base: string | null; clone: ReturnType<typeof cloneReader>; }): (release: Release) => CommitRange | null {
  const ranges: Map<string, CommitRange | null> = new Map();
  return (release: Release) => {
    const head = release.commit;
    if (head === null || base === null) return null;
    if (!ranges.has(head)) ranges.set(head, readRange({ repository, readers, base, head, clone }));
    return ranges.get(head) ?? null;
  };
}

/** A range between two commits: its status and the commits in it. */
type CommitRange = { status: string; commits: Set<string>; };

/** Whether a release contains a commit, `null` when the range could not be read. */
type ContainsAnswer = (release: Release, commit: string) => boolean | null;

/** Whether a release contains a commit as the ordered history places them, `undefined` when it does not place them. */
type InHistoryAnswer = (release: Release, commit: string) => boolean | undefined;

/**
 * One range read: from the clone when it holds both commits, else GitHub's compare, counted as a fallback.
 * @param options the repository, its readers, the two commits and the clone
 * @param options.repository the repository
 * @param options.readers the readers
 * @param options.base the older commit
 * @param options.head the newer commit
 * @param options.clone the repository's clone reader
 */
function readRange({ repository, readers, base, head, clone }: { repository: Repository; readers: Readers; base: string; head: string; clone: ReturnType<typeof cloneReader>; }): CommitRange | null {
  const range = attempt(() => clone.range({ base, head }) ?? clone.fellBack(() => { startable("compare"); return readers.range(repository, { base, head }); }));
  return range === null ? null : { status: range.status, commits: new Set(range.commits) };
}

/**
 * The ordered history of the releases, read once and only when a range can place it: `null` when none does.
 * @param options the releases, the oldest commit and the range reader
 * @param options.releases the releases, in order
 * @param options.base the oldest commit anyone will ask about, or `null`
 * @param options.rangeOf the range from `base` to a release
 */
function historyOf({ releases, base, rangeOf }: { releases: Release[]; base: string | null; rangeOf: (release: Release) => CommitRange | null; }): () => Map<string, number> | null {
  let positions: Map<string, number> | null | undefined;
  return () => {
    if (positions !== undefined) return positions;
    positions = positionsOf({ releases, base, rangeOf });
    return positions;
  };
}

/**
 * The position of each commit in the one ordered history: `base` first, then the range's commits oldest first.
 * @param options the releases, the oldest commit and the range reader
 * @param options.releases the releases, in order
 * @param options.base the oldest commit anyone will ask about, or `null`
 * @param options.rangeOf the range from `base` to a release
 */
function positionsOf({ releases, base, rangeOf }: { releases: Release[]; base: string | null; rangeOf: (release: Release) => CommitRange | null; }): Map<string, number> | null {
  const newest = releases.findLast((release) => release.commit !== null);
  const range = newest === undefined || base === null ? null : rangeOf(newest);
  const descends = range !== null && (range.status === "ahead" || range.status === "identical");
  return descends && base !== null ? new Map([[base, 0], ...[...range.commits].map((sha, index) => ([sha, index + 1] as [string, number]))]) : null;
}

/**
 * Where each release stands in the ordered history, placed once per commit.
 * @param options the repository, its readers, the clone and the history
 * @param options.repository the repository
 * @param options.readers the readers
 * @param options.clone the repository's clone reader
 * @param options.history the ordered history, `null` when none places the releases
 */
function placerOf({ repository, readers, clone, history }: { repository: Repository; readers: Readers; clone: ReturnType<typeof cloneReader>; history: () => Map<string, number> | null; }): (release: Release) => number | undefined {
  const placed: Map<string, number | undefined> = new Map();
  return (release: Release) => {
    const positions = history();
    const head = release.commit;
    if (positions === null || head === null) return undefined;
    if (!placed.has(head)) placed.set(head, placementOf({ head, positions, repository, readers, clone }));
    return placed.get(head);
  };
}

/**
 * A commit's place: its own, else its only parent's.
 * @param options the commit, the history and the readers
 * @param options.head the commit to place
 * @param options.positions the ordered history
 * @param options.repository the repository
 * @param options.readers the readers
 * @param options.clone the repository's clone reader
 */
function placementOf({ head, positions, repository, readers, clone }: { head: string; positions: Map<string, number>; repository: Repository; readers: Readers; clone: ReturnType<typeof cloneReader>; }): number | undefined {
  const parent = positions.has(head) ? null : attempt(() => clone.parentOf(head) ?? readers.parentOf?.(repository, head) ?? null);
  return positions.get(head) ?? (parent === null ? undefined : positions.get(parent));
}

/**
 * Whether a release contains a commit, from the ordered history when it places both, else from the release's range.
 * @param options the release, the commit and the answers
 * @param options.release the release
 * @param options.commit the commit
 * @param options.placeOf where a release stands
 * @param options.history the ordered history
 */
function inHistoryOf({ release, commit, placeOf, history }: { release: Release; commit: string; placeOf: (release: Release) => number | undefined; history: () => Map<string, number> | null; }): boolean | undefined {
  const at = placeOf(release);
  const wanted = history()?.get(commit);
  return at === undefined || wanted === undefined ? undefined : at >= wanted;
}

/**
 * Whether a release contains a commit, from the history or else from the release's range; `null` when the range was refused.
 * @param options the release, the commit and the answers
 * @param options.release the release
 * @param options.commit the commit
 * @param options.inHistory answers from the ordered history alone
 * @param options.rangeOf the range from `base` to a release
 * @param options.base the oldest commit anyone will ask about, or `null`
 */
function containsOf({ release, commit, inHistory, rangeOf, base }: { release: Release; commit: string; inHistory: (release: Release, commit: string) => boolean | undefined; rangeOf: (release: Release) => CommitRange | null; base: string | null; }): boolean | null {
  const known = inHistory(release, commit);
  if (known !== undefined) return known;
  const range = rangeOf(release);
  if (range === null) return null;
  return commit === base ? range.status === "ahead" || range.status === "identical" : range.commits.has(commit);
}

/**
 * For each regression row: the release that closes it (the first containing its fix commit), or none yet.
 * @param options the regression rows and the ancestry context
 * @param options.regressions the regression rows in scope
 * @param options.context what every ancestry question shares
 */
export function fixingReleases({ regressions, context }: { regressions: Regression[]; context: Context; }): { rows: FixRow[] | null; reason: string | null; } {
  const rows: FixRow[] = [];
  for (const regression of regressions) {
    if (!addFixRow(rows, { regression, context })) return { rows: null, reason: `ancestry of the fix for regression #${regression.number} could not be read` };
  }
  return { rows, reason: null };
}

function addFixRow(rows: FixRow[], asked: { regression: Regression; context: Context; }): boolean {
  const row = fixRowOf(asked);
  if (row !== null) rows.push(row);
  return row !== null;
}

/** A regression row and the release that closes it, `null` for none yet. */
type FixRow = { regression: Regression; fix: (Release & { at: number; }) | null; };

/**
 * The row of one regression: its fix placed among the releases, `null` when the placement could not be read.
 * @param options the regression and the ancestry context
 * @param options.regression the regression row in scope
 * @param options.context what every ancestry question shares
 */
function fixRowOf({ regression, context }: { regression: Regression; context: Context; }): FixRow | null {
  if (regression.fixCommit === null) return { regression, fix: null };
  const notBefore = Date.parse(regression.fixMergedAt ?? regression.openedAt);
  const { release, unreadable } = firstContaining({ ...context, commit: regression.fixCommit, notBefore: Number.isNaN(notBefore) ? 0 : notBefore });
  return unreadable ? null : { regression, fix: release };
}

/**
 * The first release that CONTAINS `commit`. A release published before `notBefore` cannot contain it, so it is not asked.
 * WHEN THE ORDERED HISTORY PLACES EVERY RELEASE THE ANSWER COSTS NO READ, so the releases are walked in time order exactly as they always were (a backport published
 * after a newer release is still handled, because nothing assumes the answers are monotone). When some release needs a read of its own range, they are BISECTED
 * instead: the merged history is linear, so once a release contains the commit every later one does, and the reads are `O(log n)` rather than one `compare` for each
 * release walked past, which no budget covers once a repository releases on every merge (a11ign/a11ign#3910).
 * A release with no commit cannot be asked: one inside the window that sits BEFORE the answer might be the one, so it makes the question unreadable.
 * `unreadable` is a question that could not be answered: it is never read as "no release contains it", which would make a change look unreleased.
 * @param options the commit and what is known about the releases
 * @param options.commit the commit to place, or `null`
 * @param options.notBefore the time before which no release can contain it, in ms
 * @param options.releases the releases, in order
 * @param options.windowStart the start of the window, in ms
 * @param options.contains answers whether a release contains a commit
 * @param options.inHistory answers from the ordered history alone, `undefined` when it cannot place them
 */
export function firstContaining({ commit, notBefore, releases, windowStart, contains, inHistory }: { commit: string | null; notBefore: number; releases: (Release & { at: number; })[]; windowStart: number; contains: ContainsAnswer; inHistory: InHistoryAnswer; }): { release: (Release & { at: number; }) | null; unreadable: boolean; } {
  const unreadable = { release: null, unreadable: true };
  if (commit === null) return unreadable;
  const candidates = releases.filter((candidate) => candidate.at >= notBefore);
  const placed = candidates.filter((candidate) => candidate.commit !== null);
  const found = firstFound({ placed, commit, contains, inHistory });
  if (found === null) return unreadable;
  const release = placed[found === -1 ? placed.length : found] ?? null;
  return askedBeforeUnreadable({ candidates, release, windowStart }) ? unreadable : { release, unreadable: false };
}

/**
 * The index of the first placed release that contains `commit`, from the ordered history when it places every one, else by bisection; `null` when a read was refused.
 * @param options the placed releases, the commit and the two answers
 * @param options.placed the releases that have a commit
 * @param options.commit the commit to place
 * @param options.contains answers whether a release contains a commit
 * @param options.inHistory answers from the ordered history alone
 */
function firstFound({ placed, commit, contains, inHistory }: { placed: (Release & { at: number; })[]; commit: string; contains: ContainsAnswer; inHistory: InHistoryAnswer; }): number | null {
  const free = placed.every((candidate) => inHistory(candidate, commit) !== undefined);
  return free ? placed.findIndex((candidate) => inHistory(candidate, commit)) : firstIndexWhere(placed.length, (index) => contains(placed[index], commit));
}

/**
 * Whether a release inside the window that sits before the answer has no commit, so the answer cannot be told apart from it.
 * @param options the candidates, the answer and the window start
 * @param options.candidates the releases not published before the commit's notBefore
 * @param options.release the release that answered, or `null` for none
 * @param options.windowStart the start of the window, in ms
 */
function askedBeforeUnreadable({ candidates, release, windowStart }: { candidates: (Release & { at: number; })[]; release: (Release & { at: number; }) | null; windowStart: number; }): boolean {
  const askedBefore = release === null ? candidates : candidates.slice(0, candidates.indexOf(release));
  return askedBefore.some((candidate) => candidate.commit === null && candidate.at >= windowStart);
}

/**
 * The smallest index in `[0, length)` at which `holds` is true, given that it is false up to some index and true from there on; `length` when it is never true.
 * `null` when `holds` could not be answered at an index it was asked about: the position is then unknown, and no neighbour's answer stands in for it.
 * @param length @param {(index: number) => boolean | null} holds @returns {number | null}
 */
function firstIndexWhere(length: number, holds: (index: number) => boolean | null): number | null {
  let bounds: IndexBounds | null = { low: 0, high: length };
  while (bounds !== null && bounds.low < bounds.high) bounds = halvedBounds(bounds, holds);
  return bounds === null ? null : bounds.low;
}

/** The indexes the answer is still among: `low` up to and including `high`. */
type IndexBounds = { low: number; high: number; };

function halvedBounds({ low, high }: IndexBounds, holds: (index: number) => boolean | null): IndexBounds | null {
  const middle = Math.floor((low + high) / 2);
  const answer = holds(middle);
  if (answer === null) return null;
  return answer ? { low, high: middle } : { low: middle + 1, high };
}
