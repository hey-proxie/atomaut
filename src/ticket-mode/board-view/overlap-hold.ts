// @ts-check
/**
 * Like the rest of `board-view/`, it is sent to the browser as one script with its relative imports dropped.
 */
import { SCAFFOLD_DIRS } from "../../host/scaffold-directories.ts";
import type { HeldClaim } from "../plan-claims/path-claims.types.ts";
import { isMergeHarmless } from "./merges-without-harm.ts";
import { throughMoves } from "./moved-paths.ts";
import { isNeverHeld } from "./never-holds.ts";
import { otherTicketFolder } from "./other-ticket-folder.ts";
import type { Claim, HitQuery, HolderTest, MeetingQuery, Overlap, OverlapHit, Overlapping, OverlapWait, Pair } from "./overlap-hold.types.ts";
import { blockingHits } from "./overlap-stack.ts";
import { isWaitingOnPerson } from "./person-wait.ts";
import { currentStepOf, currentStepPaths } from "./plan-steps.ts";
import { parsePull } from "./pull-url.ts";
import { isSmallReviewOverlap } from "./small-review-overlap.ts";
import type { ViewEntry } from "./view-types-and-filters.ts";
import { openPulls } from "./view-types-and-filters.ts";
import { repositoryOf, sequencedBlockers, waitersOn } from "./waits-on.ts";

/**
 * Split a repository-prefixed path, `<repo>:<path>`, into its repository and its path within it. PURE.
 * @param path a repository-prefixed path
 */
export const repositoryPath = (path: string): [string, string] => {
  const cut = path.indexOf(":");
  return [path.slice(0, cut), path.slice(cut + 1)];
};

/**
 * Whether a repository-prefixed `path` counts for overlap for the run `entry`: it names a file, two changes to it do not merge without harm ({@link isMergeHarmless}, HEY-297), and it is not a file its repository declares generated
 * (`entry.generated`, A11-558), which a command rebuilds, or one the board's `tickets.neverHold` names (`entry.neverHold`, HEY-319). PURE.
 */
const isCountingForOverlap = (entry: Pick<ViewEntry, "generated" | "neverHold">, path: string): boolean =>
  isWrittenByWork(entry, path) && !isMergeHarmless(repositoryPath(path)[1]) && !isNeverHeld(entry.neverHold ?? [], path);

/** `paths`, claimed by the plan of the run `entry`, without those in another ticket's folder ({@link otherTicketFolder}, HEY-319). Only a plan's claim is dropped: what a commit or a pull request really changes there still counts. PURE. */
const ownPlanPaths = (entry: ViewEntry, paths: readonly string[]): string[] => paths.filter((path) => otherTicketFolder(entry.ticket.key, path) === null);

/** Whether a repository-prefixed `path` is a file the work of the run `entry` writes by hand: it names a file of its work ({@link isNamingWorkFile}) that its repository does not declare generated. PURE. */
const isWrittenByWork = (entry: Pick<ViewEntry, "generated">, path: string): boolean => isNamingWorkFile(path) && !(entry.generated ?? []).includes(path);

/** Whether a repository-prefixed `path` names a file and not the scaffolding of a ticket's own file (see {@link SCAFFOLD_DIRS}). An empty name is a list cut short, which names no file. PURE. */
function isNamingWorkFile(path: string): boolean {
  const [, inRepository] = repositoryPath(path);
  return inRepository !== "" && SCAFFOLD_DIRS.every((directory) => !inRepository.startsWith(directory));
}

/**
 * Whether the plan paths `planned` and the changed files `changed` name files and none of them counts for the run `entry` ({@link isCountingForOverlap}, and {@link ownPlanPaths} for the plan's): the files the work changes are known
 * and none is contested, so it claims nothing and not its whole repository (A11-558, HEY-297). PURE.
 */
const isNamingOnlyUncontested = (entry: ViewEntry, planned: readonly string[], changed: readonly string[]): boolean =>
  [...planned, ...changed].some(isNamingWorkFile) && [...ownPlanPaths(entry, throughMoves(entry, planned)), ...changed].every((path) => !isCountingForOverlap(entry, path));

/** Every file each open pull request of the run `entry` changes, each in the repository that pull request is in. PURE. */
const pulledPaths = (entry: ViewEntry): string[] =>
  openPulls(entry).flatMap(({ url, repo }) => (repo === undefined ? [] : (entry.pullFiles?.[url] ?? []).map((file) => `${repo}:${file}`)));

/**
 * The files of {@link pulledPaths} that count for overlap ({@link isCountingForOverlap}). A pull request whose list was cut short holds the files listed, and no
 * others: the files past those are unknown, not untouched, and an empty name marks them. PURE.
 * @param entry the run
 */
export const pullFootprintOf = (entry: ViewEntry): string[] => pulledPaths(entry).filter((path) => isCountingForOverlap(entry, path));

const NO_CLAIM: Claim = { paths: [], repoWide: null };

/**
 * Whether a claim names nothing.
 * @param claim what a run claims, as paths and a repository
 * @param claim.paths the paths it names
 * @param claim.repoWide the repository it claims whole, or null
 */
const isEmpty = ({ paths, repoWide }: Claim): boolean => paths.length === 0 && repoWide === null;

/**
 * The repositories a claim names.
 * @param claim what a run claims, as paths and a repository
 * @param claim.paths the paths it names
 * @param claim.repoWide the repository it claims whole, or null
 */
const reposOf = ({ paths, repoWide }: Claim): Set<string> => new Set(repoWide === null ? paths.map((path) => repositoryPath(path)[0]) : [repoWide]);

/** The tracker's states that end a ticket's work: a run on such a ticket is done, or was dropped, and holds nothing once it is not live. */
export const ENDED_TICKETS: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

/**
 * Whether a run holds its footprint against the runs queued behind it: it is live, or it has a pull request still open and its ticket has not
 * ended. That is a finished run, a draft too, or a queued review round, which keeps the pull requests it continues.
 * @param entry the run
 */
export const isHolding = (entry: ViewEntry): boolean => {
  if (entry.phase === "starting" || entry.phase === "running") return true;
  const isPullsOpen = entry.phase === "finished" || entry.review !== undefined;
  return isPullsOpen && openPulls(entry).length > 0 && !ENDED_TICKETS.has(entry.trackerState ?? "");
};

/**
 * Whether two runs are sequenced on purpose: one is a blocker of the other (`waitsOn`, `stackedOn`), so they are never held against each other, and a planner is not shown the other's paths. PURE.
 * @param entry a run
 * @param other the run it is compared with
 */
export const isSequenced = (entry: ViewEntry, other: ViewEntry): boolean =>
  sequencedBlockers(entry).some(({ key }) => key === other.ticket.key) || sequencedBlockers(other).some(({ key }) => key === entry.ticket.key);

/**
 * Whether a run is at work: starting or running.
 * @param entry the run
 */
export const isLive = (entry: ViewEntry): boolean => entry.phase === "starting" || entry.phase === "running";

/**
 * Whether a run holds no path in the queue: it is not queued, it is planning, or it is a review round, since no path holds those. PURE.
 * @param entry the run
 */
const isPathless = (entry: ViewEntry): boolean => entry.phase !== "queued" || entry.plan !== undefined || entry.review !== undefined;

/**
 * Whether `other` is a run a queued run contests paths with: a run that holds its footprint, other than its own and not sequenced with it. PURE.
 * @param entry the queued run
 * @param other the run it is compared with
 */
const isCompeting = (entry: ViewEntry, other: ViewEntry): boolean => other.ticket.key !== entry.ticket.key && isHolding(other) && !isSequenced(entry, other);

/** The number of the first open pull request of `holder`, or null when it has none. PURE. */
const firstPullOf = (holder: ViewEntry): string | null => parsePull(openPulls(holder)[0]?.url ?? "")?.number ?? null;

/**
 * Every run a queued run's claim overlaps (A11-374), in queue order, with how: a run that holds its footprint ({@link isHolding}) and shares a path or a repository-wide claim with it ({@link overlapWith}), and a finished run whose open pull request's
 * files are not read yet (`pullFiles` unset) and lies in a repository the claim names, since the files it may change are unknown, so they may share one (A11-125). A run is not one that the queued run's ticket is sequenced with
 * on purpose, or that waits on it through a declared wait ({@link waitsOnTicketOf}). None of them when all they share is one file of pull requests in review ({@link isSmallReviewOverlap}, HEY-297). PURE.
 * @param entry the queued run
 * @param entries the queue
 */
export const overlapHits = (entry: ViewEntry, entries: readonly ViewEntry[]): OverlapHit[] => hitsFor(entry, entries, waitsOnTicketOf(entry, entries));

/**
 * The question whether a holder waits on a queued run's ticket through more than a blocker of its own: a ticket its idle worker declared a wait on, or one reached through the tickets those wait on ({@link waitersOn},
 * A11-272). A run parked on a wait would otherwise hold its files against the very ticket it waits for. The board is walked once, and only when a path is found shared. PURE.
 * @param entry the queued run
 * @param entries the queue
 */
function waitsOnTicketOf(entry: ViewEntry, entries: readonly ViewEntry[]): HolderTest {
  let waiters: ReadonlySet<string> | null = null;
  return (holder) => (waiters ??= waitersOn(entry.ticket.key, entries)).has(holder.ticket.key);
}

/**
 * The same runs without the exemption for a holder that waits on the queued run's ticket: the hold the wait cycles look for (see {@link overlapHolders}). PURE.
 * @param entry the queued run
 * @param entries the queue
 */
const rawOverlapHits = (entry: ViewEntry, entries: readonly ViewEntry[]): OverlapHit[] => hitsFor(entry, entries, () => false);

/**
 * The runs a queued run's claim overlaps, except those `isWaitingOnIt` says wait on its ticket. A run whose files are unread comes after those that share one: the wait names a shared file first. A run that claims its whole repository names no file for it to share, so it waits for no read.
 * @param entry the queued run
 * @param entries the queue
 * @param isWaitingOnIt whether a holder waits on the queued run's ticket
 */
function hitsFor(entry: ViewEntry, entries: readonly ViewEntry[], isWaitingOnIt: HolderTest): OverlapHit[] {
  const mine = claimOf(entry);
  if (isEmpty(mine)) return [];
  const query: HitQuery = { entry, mine, entries, isWaitingOnIt };
  const sharing = sharingHits(query);
  const hits = [...sharing, ...unreadHits(query, sharing)];
  return isSmallReviewOverlap(hits) ? [] : hits;
}

function sharingHits(query: HitQuery): OverlapHit[] {
  const { entry, mine, entries, isWaitingOnIt } = query;
  return entries.flatMap((other): OverlapHit[] => {
    const found = isCompeting(entry, other) ? overlapWith(entry, mine, other) : null;
    return found === null || isWaitingOnIt(other) ? [] : [{ holder: other, ...found }];
  });
}

function unreadHits(query: HitQuery, sharing: readonly OverlapHit[]): OverlapHit[] {
  const { entry, mine, entries, isWaitingOnIt } = query;
  const repos = reposOf(mine);
  return entries.flatMap((other): OverlapHit[] => {
    const found = mine.repoWide === null && isCompeting(entry, other) && sharing.every(({ holder }) => holder !== other) ? unreadWith(other, repos) : null;
    return found === null || isWaitingOnIt(other) ? [] : [{ holder: other, ...found }];
  });
}

/**
 * How `holder`'s claim overlaps `mine` (A11-374), or null when it does not. Two path claims overlap in the paths they share; a repository-wide claim on either side overlaps any claim in that repository (and the repository-wide claim of the
 * same one), and shares no narrower path to name. A run that names no file overlaps the runs at work in its repository and the runs that name none themselves, not every pull request open in it: what those change cannot be compared with files it has not named.
 * @param entry the queued run
 * @param mine the queued run's claim
 * @param holder the run whose claim is compared with it
 */
function overlapWith(entry: ViewEntry, mine: Claim, holder: ViewEntry): Overlapping | null {
  const theirs = holderClaimOf(holder);
  const repositoryWide = mine.repoWide ?? theirs.repoWide;
  if (repositoryWide !== null) return isMeetingInRepository({ mine, theirs, holder, repoWide: repositoryWide }) ? { repo: repositoryWide, shared: [], wait: { key: holder.ticket.key, pull: firstPullOf(holder), path: null, overlaps: [], repoWide: repositoryWide } } : null;
  const path = mine.paths.find((own) => theirs.paths.some((held) => doesPathsOverlap(own, held)));
  if (path === undefined) return null;
  const overlaps = overlapsBetween(mine.paths, theirs.paths, { waiting: entry.ticket.key, holder: holder.ticket.key });
  return { repo: repositoryPath(path)[0], shared: sharedPaths(mine.paths, theirs.paths), wait: { key: holder.ticket.key, pull: firstPullOf(holder), path: repositoryPath(path)[1], overlaps } };
}

function isMeetingInRepository(query: MeetingQuery): boolean {
  const { mine, theirs, holder, repoWide } = query;
  const isTouchingRepository = (claim: Claim): boolean => claim.repoWide === repoWide || claim.paths.some((path) => repositoryPath(path)[0] === repoWide);
  const isMeets = mine.repoWide === null || theirs.repoWide !== null || isLive(holder);
  return isMeets && isTouchingRepository(mine) && isTouchingRepository(theirs);
}

/** What `entry` holds against the runs queued behind it: the files of its reservation where it stands in for one (`reservedFiles`, HEY-319), else what its work holds ({@link workClaimOf}). PURE. */
export const holderClaimOf = (entry: ViewEntry): Claim => (entry.reservedFiles === undefined ? afterRelease(entry, workClaimOf(entry)) : { paths: entry.reservedFiles, repoWide: null });

/** `claim` as the run `entry` holds it after what it gave up (HEY-595): released, only its unmerged files; else without the paths others hold. PURE. */
function afterRelease(entry: ViewEntry, claim: Claim): Claim {
  const { released, unmerged = [], out = [] } = entry.fileRelease ?? {};
  if (released !== undefined) return { paths: unmerged.filter((path) => isCountingForOverlap(entry, path)), repoWide: null };
  const gone = new Set(out.map(({ path }) => path));
  if (claim.repoWide !== null && gone.has(`${claim.repoWide}:`)) return { paths: unmerged.filter((path) => isCountingForOverlap(entry, path)), repoWide: null };
  return gone.size === 0 ? claim : { paths: claim.paths.filter((path) => !gone.has(path)), repoWide: claim.repoWide };
}

/**
 * What a run that holds its footprint holds (A11-374): its footprint and the files its worktree has committed (`committedFiles`, A11-452), else, for a run at work, the paths its ticket's Region names, else its whole repository, since the files it
 * changes are not known. A run with commits holds those files whether or not it has pushed them, so a run that waits on a person for hours does not hold its whole repository; a run that waits on a person ({@link isWaitingOnPerson})
 * with no file known, whose worktree was read and holds no commit, holds nothing (A11-533): it has not started writing, and plans against the tree as it is when it resumes, so its wait never holds the repository's queue. An unread
 * or unreadable worktree still holds the repository, since its commits are unknown. A planning run reads and changes no file, so it holds none. A commit of only docs or tests is still work begun: the run keeps its Region's
 * paths, and holds its repository for none of the committed ones (HEY-297). A run with a pull request holds that pull request's files, which are exact: the committed files read before it opened are no longer its own.
 * @param entry the run
 */
export function workClaimOf(entry: ViewEntry): Claim {
  const committedFiles = openPulls(entry).length > 0 ? [] : (entry.committedFiles ?? []);
  const committed = committedFiles.filter((path) => isCountingForOverlap(entry, path));
  const written = committedFiles.filter((path) => isWrittenByWork(entry, path));
  const footprint = [...new Set([...footprintOf(entry), ...committed])];
  const isWorkingOnCommits = written.length > 0 && isLive(entry) && entry.plan === undefined;
  if (isWorkingOnCommits) return { paths: [...new Set([...footprint, ...regionPathsOf(entry)])], repoWide: null };
  if (footprint.length > 0 || isKnowingItsFiles(entry, committedFiles)) return { paths: footprint, repoWide: null };
  if (namedRegionPaths(entry).length > 0) return { paths: regionPathsOf(entry), repoWide: null };
  return isWaitingOnPerson(entry) && entry.committedFiles !== undefined ? NO_CLAIM : { paths: [], repoWide: repositoryOf(entry) };
}

/** Whether the files of `entry` are known without reading its worktree: it is not at work, it is planning, or its plan, its pull requests and the files it has `committed` name only files no run contests (A11-558, HEY-297). PURE. */
const isKnowingItsFiles = (entry: ViewEntry, committed: readonly string[]): boolean =>
  !isLive(entry) || entry.plan !== undefined || isNamingOnlyUncontested(entry, heldPlanPaths(entry), [...pulledPaths(entry), ...committed]);

/** The paths of {@link namedRegionPaths}, through the moves ({@link throughMoves}), that count for overlap for the run `entry`. PURE. */
const regionPathsOf = (entry: ViewEntry): string[] => throughMoves(entry, namedRegionPaths(entry)).filter((path) => isCountingForOverlap(entry, path));

/**
 * The paths the run's ticket Region names (A11-374), each in the run's repository, or in the repository it names; none where no repository is known for a bare one. PURE.
 * @param entry the run
 */
export function namedRegionPaths(entry: ViewEntry): string[] {
  const repository = repositoryOf(entry);
  return (entry.regionPaths ?? []).flatMap((path) => {
    const [named, inRepository] = repositoryPath(path);
    const own = named === "" ? repository : named;
    return own === null ? [] : `${own}:${inRepository}`;
  }).filter(isNamingWorkFile);
}

/**
 * A run's footprint: the paths its plan says its work touches (for a run on a step of a multi-step plan, that step's, see {@link heldPlanPaths}), and the files each of its open pull requests changes ({@link pullFootprintOf}). PURE.
 * @param entry the run
 */
export function footprintOf(entry: ViewEntry): string[] {
  return [...ownPlanPaths(entry, throughMoves(entry, heldPlanPaths(entry))), ...pullFootprintOf(entry)].filter((path) => isCountingForOverlap(entry, path));
}

/**
 * The plan paths a run holds (A11-175). A run on a step of a multi-step plan holds that step's paths when the plan's section for it lists any. When it lists none, a run that has a pull request open holds that
 * pull request's files alone (`footprintOf` adds them), since the files it changes are the pull request's, when its worker has ended or it is a round on that pull request (`review` is set). Any other run holds
 * the whole plan's, because the files it will change are not known (A11-125): a first run still working, or one with no pull request open. A run that is no step of a plan holds the whole plan's. PURE.
 * @param entry the run
 */
function heldPlanPaths(entry: ViewEntry): readonly string[] {
  const ofStep = currentStepPaths(entry);
  if (ofStep !== null) return ofStep;
  const isWorkerEnded = entry.phase !== "starting" && entry.phase !== "running";
  const isRoundOnItsPulls = entry.review !== undefined;
  const isOnlyPulls = currentStepOf(entry) !== null && (isWorkerEnded || isRoundOnItsPulls) && openPulls(entry).length > 0;
  return isOnlyPulls ? [] : (entry.paths ?? []);
}

/**
 * Whether two repository-prefixed paths touch the same files: they are in one repository, and are equal, or one is a directory (its path ends in
 * `/`) that holds the other. Sibling directories, and a file and a directory it is not in, do not overlap. PURE.
 * @param first a repository-prefixed path
 * @param second the other repository-prefixed path
 */
export function doesPathsOverlap(first: string, second: string): boolean {
  const [repositoryA, pathA] = repositoryPath(first);
  const [repositoryB, pathB] = repositoryPath(second);
  if (repositoryA !== repositoryB) return false;
  return pathA === pathB || (pathA.endsWith("/") && pathB.startsWith(pathA)) || (pathB.endsWith("/") && pathA.startsWith(pathB));
}

/** The repository-prefixed paths both `mine` and `theirs` name, each narrow path once, in `mine`'s order: the file where one is a file and the other a directory that holds it. PURE. */
export const sharedPaths = (mine: readonly string[], theirs: readonly string[]): string[] =>
  [...new Set(mine.flatMap((own) => theirs.filter((held) => doesPathsOverlap(own, held)).map((held) => (own.length >= held.length ? own : held))))];

/**
 * Every overlap between the claims `mine` and `held`, each narrow path once, in `mine`'s order. PURE.
 * @param mine the waiting run's paths
 * @param held the holder's paths
 * @param pair the keys of the waiting run and of the holder
 */
function overlapsBetween(mine: readonly string[], held: readonly string[], pair: Pair): Overlap[] {
  const found = new Map<string, Overlap>();
  const overlaps = mine.flatMap((own) => overlapsOf(own, held, pair));
  for (const overlap of overlaps) {
    if (!found.has(overlap.path)) found.set(overlap.path, overlap);
  }
  return found.values().toArray();
}

/**
 * The overlaps of one path of the queued run with each held path it shares a path with.
 *
 * @param own the queued run's path
 * @param held the held paths
 * @param pair the keys of the waiting run and the holder
 */
function overlapsOf(own: string, held: readonly string[], pair: Pair): Overlap[] {
  return held.filter((claim) => doesPathsOverlap(own, claim)).map((theirs) => overlapOf(own, theirs, pair));
}

/**
 * How the claim `own` of the waiting run and the claim `theirs` of the holder overlap: the narrower path, and the run whose directory claim is the wider (null when both name the same path). PURE.
 * @param own the waiting run's claim
 * @param theirs the holder's claim
 * @param pair the keys of the waiting run and of the holder
 * @param pair.waiting the key of the waiting run
 * @param pair.holder the key of the holder
 */
function overlapOf(own: string, theirs: string, { waiting, holder }: Pair): Overlap {
  const [, ownPath] = repositoryPath(own);
  const [, theirPath] = repositoryPath(theirs);
  if (ownPath === theirPath) return { path: ownPath, folderOf: null, folder: null };
  const ownIsWider = ownPath.endsWith("/") && theirPath.startsWith(ownPath);
  return ownIsWider ? { path: theirPath, folderOf: waiting, folder: ownPath } : { path: ownPath, folderOf: holder, folder: theirPath };
}

/**
 * What a queued run claims (A11-374), from the first source that names a file: the paths of its plan (for a queued step of a multi-step plan, its step's when the plan lists any for it, and not the whole plan's, A11-175), else the
 * files of its open pull requests, else the paths its ticket's Region names, else its whole repository. Of that source it claims the files that count ({@link isCountingForOverlap}), so one that names only files no run contests claims
 * nothing (HEY-297). Plan and Region paths a merged pull request moved are claimed by their new names, or not at all ({@link throughMoves}, HEY-444): the source is still chosen from the paths as written. A plan that names only another ticket's folder still names files: it claims nothing, and does not fall back to a wider source (HEY-319). Nothing for a run that holds no path (see {@link isPathless}), one started anyway past its overlap (`overlapOverride`), and one whose repository is not known. PURE.
 * @param entry the queued run
 */
export function claimOf(entry: ViewEntry): Claim {
  if (isPathless(entry) || entry.overlapOverride !== undefined) return NO_CLAIM;
  const planned = currentStepPaths(entry) ?? entry.paths ?? [];
  const pulled = pulledPaths(entry);
  const sources = [planned, pulled, namedRegionPaths(entry)];
  const named = sources.find((paths) => paths.some(isNamingWorkFile));
  if (named === undefined) return { paths: [], repoWide: repositoryOf(entry) };
  const current = named === pulled ? named : throughMoves(entry, named);
  const paths = (named === planned ? ownPlanPaths(entry, current) : current).filter((path) => isCountingForOverlap(entry, path));
  return paths.length > 0 ? { paths, repoWide: null } : NO_CLAIM;
}

/** How a finished run's open pull request that has no files read yet holds a repository one of the repositories `repos` names: it holds it alone, and no path of it is named. Null when `holder` is no such run. PURE. */
function unreadWith(holder: ViewEntry, repos: ReadonlySet<string>): Overlapping | null {
  if (holder.phase !== "finished" || holder.pullFiles !== undefined) return null;
  const pull = openPulls(holder).find(({ repo }) => repo !== undefined && repos.has(repo));
  return pull === undefined ? null : { repo: pull.repo ?? "", shared: [], wait: { key: holder.ticket.key, pull: parsePull(pull.url)?.number ?? null, path: null, overlaps: [] } };
}

/**
 * Why a queued run waits, for a file or a repository it shares with a run already held in it (see {@link isHolding}), or null when it waits on none. A run is not held by one of whose blockers it is or that is one of its blockers, since those
 * are sequenced on purpose (`waitsOn`, `stackedOn`). Tickets planned together are worked as separate runs, and are held against each other like any others. A review round, a conflict round and a planning run are never held.
 * What a run claims is {@link claimOf}: its plan's paths, else its open pull requests' files, else its ticket's Region, else its whole repository; a run with no repository known claims nothing.
 * OVERLAP MEANS STACK, NOT WAIT (A11-374): a run that overlaps a run it can stack on ({@link overlapStackOf}) waits for none, and starts at once on the most recently updated one's branch. It waits only while no run it overlaps has a branch to
 * build on, and then `unpushed` says so. A held run whose open pull request's files are not read yet holds its repository's paths, since they may share one (A11-125). The first run that overlaps holds it, and every path the two share is
 * named in `overlaps` (A11-212). `entries` is the whole queue, or the queue with the runs a pass has just chosen counted as starting, so a batch of starts keeps to one another. PURE.
 * The run waits for a branch to push only where it is recorded as stacked on that run (HEY-184): the board starts no new stack, so any other run waits for the run it overlaps to merge. The queue (`queue.ts`) starts a run only when `overlapWait` finds none.
 * @param entry the queued run
 * @param entries the queue, or the queue with the runs a pass has just chosen counted as starting
 */
export function overlapWait(entry: ViewEntry, entries: readonly ViewEntry[]): OverlapWait | null {
  const [first] = blockingHits(entry, overlapHits(entry, entries));
  if (first === undefined) return null;
  const isPushable = entry.overlapStack?.key === first.holder.ticket.key && repositoryOf(entry) === first.repo && first.holder.ticket.branch !== undefined;
  return isPushable ? { ...first.wait, unpushed: true } : first.wait;
}

/**
 * The keys of every run whose footprint a queued run contests, whether or not that run waits on the queued run's ticket (A11-272): the hold {@link overlapWait} would find without its exemption for a holder that waits
 * on the ticket, and every such holder, not the first. The wait cycles read this (`wait-cycles.ts`): with the exemption, the hold that makes a run and the ticket it waits on wait on each other is gone, and the cycle
 * with it. A run held only because a pull request's files are not read yet is not counted: that is a hold on a finished run, which waits on nothing. PURE.
 * @param entry the queued run
 * @param entries the queue
 */
export function overlapHolders(entry: ViewEntry, entries: readonly ViewEntry[]): string[] {
  const shared = rawOverlapHits(entry, entries).filter(({ wait }) => wait.path !== null || wait.repoWide !== undefined);
  return blockingHits(entry, shared).map(({ holder }) => holder.ticket.key);
}

/**
 * The paths every other queued or running ticket holds, as a planner is shown them (A11-212): for each run that holds its footprint (`running`, or `open pull request`) that footprint, and for each queued run that
 * contests paths the ones it contests (`queued`). A run is left out when it is one of `selves` or sequenced on purpose with one of them (its blockers, and the runs it blocks, see {@link isSequenced}), and so is a run that holds
 * nothing. `selves` is the ticket being planned, or every ticket of the batch being planned. PURE.
 * @param entries the queue's runs
 * @param selves the tickets being planned
 */
export function heldClaims(entries: readonly ViewEntry[], selves: readonly ViewEntry[]): HeldClaim[] {
  const keys = new Set(selves.map(({ ticket }) => ticket.key));
  return entries.filter((other) => !keys.has(other.ticket.key) && selves.every((self) => !isSequenced(self, other))).flatMap((other) => {
    const paths = isHolding(other) ? holderClaimOf(other).paths : claimOf(other).paths;
    return paths.length === 0 ? [] : { key: other.ticket.key, state: claimState(other), paths };
  });
}

/**
 * Why a run holds paths a planner is shown: it is `running`, it has an `open pull request`, or it is still `queued` and contests them. PURE.
 * @param run the queue entry the planner is shown
 */
function claimState(run: ViewEntry): string {
  if (run.phase === "starting" || run.phase === "running") return "running";
  return isHolding(run) ? "open pull request" : "queued";
}

/**
 * What the board says about a queued run that has paths declared, when a run that holds its repository has a pull request whose list of files was
 * cut short (A11-117): each such pull request, as "A11-98 #12 lists only part of its changed files, so a clash in the rest shows only as a conflict
 * on the pull request". It says what is unknown and does not hold the run, so it is never worded as a wait; null when there is none. PURE.
 * @param entry the queued run
 * @param entries the queue
 */
export function cutListNote(entry: ViewEntry, entries: readonly ViewEntry[]): string | null {
  const mine = claimOf(entry);
  if (isEmpty(mine)) return null;
  const repos = reposOf(mine);
  const notes = entries.filter((other) => isCompeting(entry, other)).flatMap((other) => openPulls(other)
    .filter(({ url, repo }) => repo !== undefined && repos.has(repo) && (other.pullFiles?.[url] ?? []).includes(""))
    .map(({ url }) => `${other.ticket.key} #${parsePull(url)?.number ?? url} lists only part of its changed files, so a clash in the rest shows only as a conflict on the pull request.`));
  return notes.length === 0 ? null : notes.join(" ");
}
