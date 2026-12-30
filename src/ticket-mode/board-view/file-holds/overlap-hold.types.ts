import type { ViewEntry } from "../view-types-and-filters.ts";

/**
 * What a run claims of a repository's files (A11-374): counted `paths`, or, when it has no file to name, its whole `repoWide` repository. A repository-wide claim overlaps every run that is live in that repository or holds a path in it,
 * so a ticket that was queued without a plan is not treated as overlapping nothing. It is its own kind of claim and not a path, since no path can spell "everything in the repository" (see {@link pathsOverlap}).
 */
export type Claim = Readonly<{ paths: readonly string[]; repoWide: string | null }>;

/**
 * One path two runs both claim: `path` is the narrower of the two, the file where one is a file, and within its repository. `folderOf` is the key of the run whose directory claim made the overlap, and `folder` that
 * directory, or both null when the two name the same path (A11-212).
 */
export type Overlap = Readonly<{ path: string; folderOf: string | null; folder: string | null }>;

/**
 * The run a queued run waits on: its key, the number of its first open pull request when it has one, the first of the waiting run's own paths that overlaps (`path`, which Start anyway records), and every
 * path both touch with whose directory claim made it, or null and none for a run whose pull request's files are not read yet, so that the run is held by its repository alone (A11-125). `repoWide` is the repository when one of the two claims all of it and so nothing narrower is shared (A11-374). `unpushed` marks a holder
 * the run could stack on once it has pushed a branch to build on (A11-374, set by {@link overlapWait}).
 */
export type OverlapWait = Readonly<{ key: string; pull: string | null; path: string | null; overlaps: readonly Overlap[]; repoWide?: string; unpushed?: true }>;

/** The keys of the waiting run and of the run that holds the paths it waits on. */
export type Pair = Readonly<{ waiting: string; holder: string }>;

/** How a run's claim overlaps a holder's: the wait it would be told, the repository the overlap is in, and every repository-prefixed path the two share ({@link sharedPaths}), none where the wait names no file. */
export type Overlapping = Readonly<{ wait: OverlapWait; repo: string; shared: readonly string[] }>;

/** A run that holds files the waiting run claims, and how they overlap. */
export type OverlapHit = Readonly<Overlapping & { holder: ViewEntry }>;

/** What the overlap search asks of a run: its own claim, the runs it may overlap, and whether a holder waits on it. */
export type HitQuery = Readonly<{ entry: ViewEntry; mine: Claim; entries: readonly ViewEntry[]; isWaitingOnIt: (holder: ViewEntry) => boolean }>;

/** Whether a holder waits on the queued run's ticket, through a blocker or a declared wait. */
export type HolderTest = (holder: ViewEntry) => boolean;

/** The claims and the holder a repository-wide overlap is asked about, with the repository both name. */
export type MeetingQuery = Readonly<{ mine: Claim; theirs: Claim; holder: ViewEntry; repoWide: string }>;
