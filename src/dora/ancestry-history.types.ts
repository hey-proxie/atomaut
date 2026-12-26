import type { cloneReader } from "./clone-ancestry.ts";
import type { Readers, Regression, Release, Repository } from "./index.types.ts";

/** The clone reader of one repository, as `cloneReader` makes it. */
export type CloneReader = ReturnType<typeof cloneReader>;

/** A release with the time it was published, in ms. */
export type TimedRelease = Release & { at: number; };

/** A range between two commits: its status and the commits in it. */
export type CommitRange = { status: string; commits: Set<string>; };

/** Whether a release contains a commit, `null` when the range could not be read. */
export type ContainsAnswer = (release: Release, commit: string) => boolean | null;

/** Whether a release contains a commit as the ordered history places them, `undefined` when it does not place them. */
export type InHistoryAnswer = (release: Release, commit: string) => boolean | undefined;

/** The range from the oldest commit to a release's commit, `null` when it cannot be read. */
export type RangeOf = (release: Release) => CommitRange | null;

/** Where a release stands in the ordered history, `undefined` when the history does not place it. */
export type PlaceOf = (release: Release) => number | undefined;

/** What the first release that contains a commit is asked with: the commit, its earliest time, the releases, the window and the two answers. */
export type FirstContainingOptions = {
  commit: string | null;
  notBefore: number;
  releases: TimedRelease[];
  windowStart: number;
  contains: ContainsAnswer;
  inHistory: InHistoryAnswer;
};

/** What every ancestry question shares: the releases, the answers, and the window, without the commit and its time. */
export type Context = Omit<FirstContainingOptions, "commit" | "notBefore">;

/** The repository, its readers, the oldest commit anyone will ask about, the releases and its clone reader. */
export type AncestryOptions = { repository: Repository; readers: Readers; base: string | null; releases: Release[]; clone: CloneReader; };

/** The answers of one repository's ancestry: whether a release contains a commit, and the ordered history's answer alone. */
export type AncestryAnswers = { contains: ContainsAnswer; inHistory: InHistoryAnswer; source: () => string; };

/** What a range is read from: the repository, its readers, the oldest commit and its clone reader. */
export type RangeReaderOptions = { repository: Repository; readers: Readers; base: string | null; clone: CloneReader; };

/** One range read between two commits, from the repository, its readers and its clone reader. */
export type RangeReadOptions = { repository: Repository; readers: Readers; base: string; head: string; clone: CloneReader; };

/** The ordered history of the releases: each commit's position in it, `null` when none places them. */
export type HistoryRead = () => Map<string, number> | null;

/** The history once it is read: `positions` is `null` when no history can place the releases. */
export type HistoryMemo = { positions: Map<string, number> | null };

/** The releases and the range reader the ordered history is read from. */
export type HistoryOptions = { releases: Release[]; base: string | null; rangeOf: RangeOf; };

/** What a release's place is read from: the repository, its readers, its clone reader and the ordered history. */
export type PlacerOptions = { repository: Repository; readers: Readers; clone: CloneReader; history: HistoryRead; };

/** One commit's place: the commit, the ordered history and where it is read from. */
export type PlacementOptions = { head: string; positions: Map<string, number>; repository: Repository; readers: Readers; clone: CloneReader; };

/** Whether a release contains a commit from the ordered history, given where the release stands. */
export type InHistoryOptions = { release: Release; commit: string; placeOf: PlaceOf; history: HistoryRead; };

/** Whether a release contains a commit, from the history or else from the release's range. */
export type ContainsOptions = { release: Release; commit: string; inHistory: InHistoryAnswer; rangeOf: RangeOf; base: string | null; };

/** The regression rows in scope and the ancestry context they are placed with. */
export type FixingOptions = { regressions: Regression[]; context: Context; };

/** The release placements of the regression rows, or the reason they could not be read. */
export type FixingResult = { rows: FixRow[] | null; reason: string | null; };

/** One regression and the context it is placed with. */
export type FixRowRequest = { regression: Regression; context: Context; };

/** A regression row and the release that closes it, `null` for none yet. */
export type FixRow = { regression: Regression; fix: TimedRelease | null; };

/** The release that contains a commit, and whether the question could not be answered. */
export type ContainingAnswer = { release: TimedRelease | null; unreadable: boolean; };

/** The releases that have a commit, the commit and the two answers that place it. */
export type FirstFoundOptions = { placed: TimedRelease[]; commit: string; contains: ContainsAnswer; inHistory: InHistoryAnswer; };

/** The candidate releases, the answer and the window start the unreadable check reads. */
export type AskedBeforeOptions = { candidates: TimedRelease[]; release: TimedRelease | null; windowStart: number; };

/** Whether `index` answers the question, `null` when it could not be answered there. */
export type IndexProbe = (index: number) => boolean | null;

/** The indexes the answer is still among: `low` up to and including `high`. */
export type IndexBounds = { low: number; high: number; };
