// @ts-check
/**
 * What a run claims: a queued one's paths, and what one that holds its footprint holds against those behind it.
 */
import { currentStepOf, currentStepPaths } from "../../steps/plan-steps.ts";
import { openPulls, type ViewEntry } from "../../view-types-and-filters.ts";
import { isWaitingOnPerson } from "../../waits/person-wait.ts";
import { repositoryOf } from "../../waits-on.ts";
import { throughMoves } from "../moved-paths.ts";
import type { Claim } from "../overlap-hold.types.ts";
import { isCountingForOverlap, isNamingOnlyUncontested, isNamingWorkFile, isWrittenByWork, ownPlanPaths, repositoryPath } from "./counted-paths.ts";
import { rememberedBy } from "./remembered.ts";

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
export const isEmpty = ({ paths, repoWide }: Claim): boolean => paths.length === 0 && repoWide === null;

/**
 * The repositories a claim names.
 * @param claim what a run claims, as paths and a repository
 * @param claim.paths the paths it names
 * @param claim.repoWide the repository it claims whole, or null
 */
export const reposOf = ({ paths, repoWide }: Claim): Set<string> => new Set(repoWide === null ? paths.map((path) => repositoryPath(path)[0]) : [repoWide]);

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

/** What `entry` holds against the runs queued behind it: the files of its reservation where it stands in for one (`reservedFiles`, HEY-319), else what its work holds ({@link workClaimOf}). Worked out once for each entry. PURE. */
export const holderClaimOf = rememberedBy(holderClaimWorkedOut);

function holderClaimWorkedOut(entry: ViewEntry): Claim {
  return entry.reservedFiles === undefined ? afterRelease(entry, workClaimOf(entry)) : { paths: entry.reservedFiles, repoWide: null };
}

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
 * What a queued run claims (A11-374), from the first source that names a file: the paths of its plan (for a queued step of a multi-step plan, its step's when the plan lists any for it, and not the whole plan's, A11-175), else the
 * files of its open pull requests, else the paths its ticket's Region names, else its whole repository. Of that source it claims the files that count ({@link isCountingForOverlap}), so one that names only files no run contests claims
 * nothing (HEY-297). Plan and Region paths a merged pull request moved are claimed by their new names, or not at all ({@link throughMoves}, HEY-444): the source is still chosen from the paths as written. A plan that names only another ticket's folder still names files: it claims nothing, and does not fall back to a wider source (HEY-319). Nothing for a run that holds no path (see {@link isPathless}), one started anyway past its overlap (`overlapOverride`), and one whose repository is not known. PURE.
 * Worked out once for each entry.
 * @param entry the queued run
 */
export const claimOf = rememberedBy(claimWorkedOut);

function claimWorkedOut(entry: ViewEntry): Claim {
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
