/**
 * The shapes of the data a DORA reading is built from: repositories, releases, merged pull requests, regression rows, the readers that fetch them, and the ranges they compare.
 */

import type { CloneGit } from "./clone-git.types.ts";
import type { changeFailure, deploymentFrequency, timeToRestore } from "./metric-measures.ts";

/** A repository the DORA reading covers: its GitHub name, how it is released, and the paths whose changes are releasable. */
export type Repository = { repo: string, release: { kind: "npm", package: string } | { kind: "tag" }, releasablePaths: string[] };
/**
 * `commit` is null when it could not be resolved, and for a release older than the window, which no change in it can be in
 */
export type Release = { id: string, publishedAt: string, commit: string | null, deprecated: boolean };
/** `paths` null: the file list was truncated; `body` is the pull request's description, `null` when it has none */
export type MergedPr = { number: number, mergedAt: string, mergeCommit: string | null, paths: string[] | null, body: string | null };
/** `fixCommit`: the merge commit of the pull request that closed it, merged at `fixMergedAt` */
export type Regression = { number: number, openedAt: string, closedAt: string | null, fixCommit: string | null, fixMergedAt: string | null };
/**
 * `parentOf` is the commit's only parent, `null` for none or two; a reader without it places a release by its own commit alone. `promotions` is where `latest` moved: a reader without it leaves the two channel readings `unknown`. `distTags` is the npm package's dist-tags, which say whether it HAS a `next` channel (#4040): a reader without it leaves that question unasked, and the repository is read as one that has the channel
 */
export type Readers = { releases: (repository: Repository, window: ReleaseWindow) => Release[] | null, mergedPrs: (repository: Repository, window: { since: string | null }) => MergedPr[] | null, regressions: (repository: Repository, window: { since: string }) => Regression[] | null, range: (repository: Repository, commits: { base: string, head: string }) => Range | null, parentOf?: (repository: Repository, commit: string) => string | null, promotions?: (repository: Repository, window: { since: string }) => PromotionRecords | null, distTags?: (repository: Repository) => Record<string, string> | null };
/**
 * What a releases read is given: `since`, and `tagCommit`, the commit a tag names read from the declared clone with NO call of its own. It answers `null` for a tag the clone does not
 * hold (or where no clone is declared), and only for THAT tag does a reader fall back to asking GitHub, so a repository with 400 tags in the window is not 400 `commits/<tag>` calls.
 */
export type ReleaseWindow = { since: string, tagCommit?: (tag: string) => string | null };
/**
 * `latest` is the version the `latest` dist-tag names now (`null`: it names none); `notes` is the notes of each version's GitHub Release, keyed by version, and a version with no Release has no key
 */
export type PromotionRecords = { latest: string | null, notes: Record<string, string> };
/**
 * GitHub's compare of `base...head`: `status` is `ahead`/`identical` when `base` is in `head`'s history, `behind`/`diverged` when it is not; `commits` are the commits in `head`'s history that are not in `base`'s, so a commit is in `head` exactly when it is in that list or is `base` itself Every reader answers `null` (or throws) for a read that was REFUSED, and `[]` only for a read that found nothing.
 */
export type Range = { status: string, commits: string[] };

/** `host.json`'s `clones`, by repository NAME (`agent-org`, not `a11ign/agent-org`). `unreadable` is why the declaration could not be read, so a missing clone is told from a missing declaration. `open` reads a declared clone, through git by default; a test stands one in. */
export type DeclaredClones = { clones: Readonly<Record<string, string>>; unreadable?: string; open?: (path: string) => CloneGit };

/** The deployment frequency block of a reading. */
export type FrequencyBlock = ReturnType<typeof deploymentFrequency>;
/** The lead time block: its median and maximum over the merges, and how long the oldest unreleased one has waited. */
export type LeadTimeBlock = { medianMinutes: number | null; maxMinutes: number | null; changes: number; unreleased: number; oldestUnreleasedMinutes: number | null; undefinedBecause: string | null };
/** The `next` to `latest` block of a reading. */
export type PromotionBlock = { medianMinutes: number | null; maxMinutes: number | null; versions: number; unpromoted: number; superseded: number; oldestUnpromotedMinutes: number | null; undefinedBecause: string | null };
/** The share of the window's versions that `latest` has pointed at. */
export type QualifiedBlock = { value: number; qualified: number; published: number; fewVersions: boolean; undefinedBecause: null };
/** A channel block with nothing to measure, and why. */
export type UndefinedBlock = { undefinedBecause: string };
/** The change failure block of a reading. */
export type FailureBlock = ReturnType<typeof changeFailure>;
/** The time to restore block of a reading. */
export type RestoreBlock = ReturnType<typeof timeToRestore>;
/** Any block a metric is read from. */
export type MetricBlock = FrequencyBlock | LeadTimeBlock | PromotionBlock | QualifiedBlock | UndefinedBlock | FailureBlock | RestoreBlock;
