// @ts-check
/**
 * The paths runs claim that a merged pull request moved (HEY-444): read from the board's clones beside a pass, as the generated files are (`generated-files/read.ts`), kept, and stamped on each run, which the overlap search
 * and the card read. A read that fails keeps the last answer, so a failure makes the board stricter and never looser.
 */
import { withinTime } from "../../install/time-limit.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { moveKey } from "../board-view/file-holds/moved-paths.ts";
import type { MovedPath, ReplanMove } from "../board-view/file-holds/moved-paths.types.ts";
import { namedRegionPaths } from "../board-view/file-holds/overlap-hold/claims.ts";
import { repositoryPath } from "../board-view/file-holds/overlap-hold/counted-paths.ts";
import { ENDED_TICKETS } from "../board-view/file-holds/overlap-hold/holding-runs.ts";
import { currentStepPaths } from "../board-view/steps/plan-steps.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { defaultRef } from "../generated-files/read.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { doesResumeStoppedSession } from "../queue/waits/queue-blocker-wait.ts";
import { moveOf } from "./find.ts";
import type { Clone, DiffRow, Found } from "./find.types.ts";
import type { Claims, DatedPath, KeptMoves, PathsOf, RepositoryRead, RunRepository } from "./read.types.ts";

/** How often a repository is read at most. */
export const MOVED_TTL_MS = 60_000;

/** How long before the plan was written a removal is still looked for: a merge commit is made some minutes before it lands. */
const MARGIN_MS = 30 * 60_000;

/** What each pool (its context) kept, by repository. */
const kept = new WeakMap<object, Map<string, KeptMoves>>();
/** The file lists of the commits each pool has read, by repository and commit. */
const diffs = new WeakMap<object, Map<string, Map<string, readonly DiffRow[]>>>();

/**
 * The repositories to read now: those a run claims a path in that were never read or were read {@link MOVED_TTL_MS} ago. The time is taken here, as the read is begun, so the next pass does not ask again while it is out.
 * @param context the pool's context
 */
export function takeMovedToRead(context: PoolContext): Map<string, Claims> {
  const at = context.now();
  const claims = claimsByRepository(context, context.store.get().entries.filter(isClaiming), claimedPathsOf);
  const due = [...claims].filter(([repository]) => at - (keptFor(context).get(repository)?.at ?? -Infinity) >= MOVED_TTL_MS);
  for (const [repository] of due) keptFor(context).set(repository, { asked: "", ...keptFor(context).get(repository), at });
  return new Map(due);
}

/** Whether the run `entry` can still hold another by a path: it is queued or at work, or has a pull request open on a ticket that has not ended. PURE. */
const isClaiming = (entry: Entry): boolean =>
  ["queued", "starting", "running"].includes(entry.phase) || (openPulls(entry).length > 0 && !ENDED_TICKETS.has(entry.trackerState ?? ""));

/** Every path the run `entry` claims from its plan or its ticket's Region, each once. PURE. */
const claimedPathsOf = (entry: Entry): string[] => [...new Set([...planPathsOf(entry), ...namedRegionPaths(entry)])];

/** Every path of the plan of the run `entry`, its steps' included. PURE. */
const planPathsOf = (entry: Entry): string[] => [...(entry.paths ?? []), ...Object.values(entry.stepPaths ?? {}).flat()];

/**
 * The paths each repository this machine has a clone of is asked about.
 * @param context the pool's context, which names the clones
 * @param runs the runs whose paths are asked about
 * @param paths which paths of each run
 */
function claimsByRepository(context: PoolContext, runs: readonly Entry[], paths: PathsOf): Map<string, Claims> {
  const found = new Map<string, Map<string, number>>();
  const claimed = runs.flatMap((entry) => datedPaths(entry, paths(entry)));
  for (const each of claimed) if (each.path !== "" && context.settings.clones?.[each.repository] !== undefined) addClaim(found, each);
  return new Map(found);
}

/** Each of the `paths` of the run `entry` in its repository, with the time from which a removal matters to that run. PURE. */
function datedPaths(entry: Entry, paths: readonly string[]): DatedPath[] {
  const since = sinceOf(entry);
  return paths.map((each) => {
    const [repository, path] = repositoryPath(each);
    return { repository, path, since };
  });
}

/** Add the `path` of `repository`, looked for `since` that time, to the claims in `found`, keeping the earliest time. */
function addClaim(found: Map<string, Map<string, number>>, { repository, path, since }: DatedPath): void {
  const claims = found.get(repository) ?? new Map<string, number>();
  const earliest = Math.min(since, claims.get(path) ?? since);
  found.set(repository, claims.set(path, earliest));
}

/** What the run `entry` knows of when its plan was written: its stamp, else what it kept of an earlier run's. PURE. */
const planReadFor = (entry: Entry): Entry["planRead"] => entry.plannedAgainst ?? entry.planRead;

/** The time from which a removal matters to the run `entry`: its plan's writing, else its queueing, less {@link MARGIN_MS}. PURE. */
function sinceOf(entry: Entry): number {
  const read = planReadFor(entry);
  const written = Date.parse(read?.ticketRead ?? read?.updatedAt ?? "");
  return (Number.isNaN(written) ? entry.queuedAt : written) - MARGIN_MS;
}

/**
 * Read what became of each claimed path in each clone, and keep it for {@link stampMoved}. A branch and a set of paths as last read are not read again. Never throws. Returns whether any answer changed.
 * @param context the pool's context
 * @param due the paths to ask each repository about
 */
export async function readMoved(context: PoolContext, due: ReadonlyMap<string, Claims>): Promise<boolean> {
  const changed = await Promise.all([...due].map(([repository, claims]) => didReadChange(context, repository, claims)));
  return changed.includes(true);
}

/**
 * Whether reading `repository` again gave another answer than the one kept. A failed read is said and keeps the last answer.
 * @param context the pool's context
 * @param repository the clone's name
 * @param claims the paths asked about
 */
async function didReadChange(context: PoolContext, repository: string, claims: Claims): Promise<boolean> {
  try {
    const isChanged = await didKeepChange(context, { repository, clone: await cloneOf(context, repository), claims });
    return isChanged;
  } catch (error) {
    sayUnread(context, repository, error);
    return false;
  }
}

/**
 * Read and keep the moves of `read`, unless its branch and paths are those last read, and say whether they changed.
 * @param context the pool's context
 * @param read the repository, its clone and the paths asked about
 */
async function didKeepChange(context: PoolContext, read: RepositoryRead): Promise<boolean> {
  const before = keptFor(context).get(read.repository);
  const asked = await askedOf(read);
  if (before?.asked === asked) return false;
  const moves = await movesIn(context, read);
  keptFor(context).set(read.repository, { at: before?.at ?? context.now(), asked, moves });
  return JSON.stringify([...(before?.moves ?? [])]) !== JSON.stringify([...moves]);
}

/** What a read asks: the commit the branch of `clone` is at, and the paths of `claims` with their times. */
async function askedOf({ clone, claims }: RepositoryRead): Promise<string> {
  const head = await clone.git(clone.folder, ["rev-parse", clone.ref]);
  const sorted = [...claims].toSorted(([first], [second]) => first.localeCompare(second));
  return `${head.trim()} ${JSON.stringify(sorted)}`;
}

/**
 * The clone of `repository` as a read asks it, at its default branch as last fetched.
 * @param context the pool's context
 * @param repository the clone's name
 */
async function cloneOf(context: PoolContext, repository: string): Promise<Clone> {
  const folder = context.settings.clones[repository];
  const ofPool = diffs.get(context) ?? new Map<string, Map<string, readonly DiffRow[]>>();
  diffs.set(context, ofPool);
  const read = ofPool.get(repository) ?? new Map<string, readonly DiffRow[]>();
  ofPool.set(repository, read);
  return { git: context.git, folder, ref: await defaultRef(context.git, folder), diffs: read };
}

/**
 * The moves of the paths of `read`, by `<repo>:<path>`, within the pool's read limit.
 * @param context the pool's context
 * @param read the repository, its clone and the paths asked about
 */
async function movesIn(context: PoolContext, read: RepositoryRead): Promise<Map<string, Found>> {
  return withinTime(context.readMs, `the read of ${read.repository}'s moved files`, movesOneByOne(read));
}

/** The moves of the paths of `claims` in `clone`, one path after the other, each by its path in `repository`. */
async function movesOneByOne({ repository, clone, claims }: RepositoryRead): Promise<Map<string, Found>> {
  const moves = new Map<string, Found>();
  for (const [path, since] of claims) {
    const found = await moveOf(clone, path, new Date(since).toISOString());
    if (found !== null) moves.set(`${repository}:${path}`, found);
  }
  return moves;
}

/**
 * Say once for each reason that the moves of `repository` could not be read.
 * @param context the pool's context
 * @param repository the clone's name
 * @param error why the read failed
 */
function sayUnread(context: PoolContext, repository: string, error: unknown): void {
  const said = `moved:${repository}:${messageOf(error)}`;
  if (!context.recordSaid.has(said)) log(`${repository}: which files a pull request moved could not be read, so the last answer stands: ${messageOf(error)}`);
  context.recordSaid.add(said);
}

/**
 * `queue` with each run's moved paths, as last read. A run whose moves are those it holds is left as it is, so nothing is written when nothing changed.
 * @param context the pool's context
 * @param queue the queue whose runs are stamped
 */
export function stampMoved(context: PoolContext, queue: Queue): Queue {
  const entries = queue.entries.map((entry) => withMoved(entry, isClaiming(entry) ? movesOfRun(context, entry) : []));
  return entries.some((entry, at) => entry !== queue.entries[at]) ? { ...queue, entries } : queue;
}

/** `entry` with `moves` as its moved paths, or without the field for none; the same entry when it holds them already. PURE. */
function withMoved(entry: Entry, moves: readonly MovedPath[]): Entry {
  if (JSON.stringify(entry.movedPaths ?? []) === JSON.stringify(moves)) return entry;
  const rest = withoutKeys(entry, "movedPaths");
  return moves.length === 0 ? rest : { ...rest, movedPaths: moves };
}

/**
 * The moves of the run `entry`, from the last reads; a repository not read yet keeps what the run holds of it.
 * @param context the pool's context
 * @param entry the run
 */
function movesOfRun(context: PoolContext, entry: Entry): MovedPath[] {
  return claimedPathsOf(entry).flatMap((path) => {
    const moves = keptFor(context).get(repositoryPath(path)[0])?.moves;
    if (moves === undefined) return (entry.movedPaths ?? []).filter(({ from }) => from === path);
    const found = moves.get(path);
    const move = found === undefined ? undefined : movedPathOf(path, found);
    return move !== undefined && isCounting(entry, move) ? [withReplan(context, entry, move)] : [];
  });
}

/**
 * `found` as the move of the path `from`, in the repository `from` names. PURE.
 * @param from the path as the run names it
 * @param found the move as its clone tells it
 */
function movedPathOf(from: string, found: Found): MovedPath {
  const [repository] = repositoryPath(from);
  return { from, to: found.to === null ? null : `${repository}:${found.to}`, pull: found.pull, commit: found.commit, at: found.at };
}

/** Whether `move` counts for the run `entry`: it was made since its plan was written, and the plan does not name a path it was already told moved (it then means to create it). PURE. */
function isCounting(entry: Entry, move: MovedPath): boolean {
  const isTold = (planReadFor(entry)?.told ?? []).includes(moveKey(move)) && planPathsOf(entry).includes(move.from);
  return Date.parse(move.at) >= sinceOf(entry) && !isTold;
}

/**
 * `move` with what the board does about the plan of the run `entry` when the plan's current paths name a path that is gone.
 * @param context the pool's context, which says whether the board can plan again
 * @param entry the run
 * @param move one of its moves
 */
function withReplan(context: PoolContext, entry: Entry, move: MovedPath): MovedPath {
  const isGoneFromPlan = move.to === null && (currentStepPaths(entry) ?? entry.paths ?? []).includes(move.from);
  if (!isGoneFromPlan || !isStartedAfresh(entry)) return move;
  const isPossible = planReadFor(entry) !== undefined && context.settings.planner !== null && context.source.detachPlan !== undefined;
  return { ...move, replan: isPossible ? "due" : "cannot" };
}

/** Whether the run `entry` is a queued work run that starts a worker afresh, which is when its plan can be written again. PURE. */
const isStartedAfresh = (entry: Entry): boolean => entry.phase === "queued" && entry.plan === undefined && entry.review === undefined && !doesResumeStoppedSession(entry);

/**
 * The moves of the paths the plan of the queued run `entry` claims now, read from the clones at this moment, so a start just after a fetch is not missed. A repository that cannot be read gives what the run holds of it.
 * @param context the pool's context
 * @param entry the run about to start
 */
export async function movesNow(context: PoolContext, entry: Entry): Promise<ReplanMove[]> {
  const planned = currentStepPaths(entry) ?? entry.paths ?? [];
  const claims = claimsByRepository(context, [entry], () => planned);
  const read = await Promise.all([...claims].map(([repository, ofRepository]) => movesNowIn(context, { entry, repository, claims: ofRepository })));
  return read.flat().filter((move) => isCounting(entry, move));
}

/**
 * The moves of one repository for one run, each with the files its pull request added.
 * @param context the pool's context
 * @param asked the run, the repository and its paths
 */
async function movesNowIn(context: PoolContext, asked: RunRepository): Promise<ReplanMove[]> {
  const { repository, claims } = asked;
  try {
    const moves = await movesIn(context, { repository, claims, clone: await cloneOf(context, repository) });
    return [...moves].map(([from, found]) => ({ ...movedPathOf(from, found), added: found.added.map((path) => `${repository}:${path}`) }));
  } catch (error) {
    sayUnread(context, repository, error);
    return heldMovesOf(asked);
  }
}

/** What the run `entry` already holds of the moves of the paths `claims` asked of `repository`, with no files to list. PURE. */
function heldMovesOf({ entry, repository, claims }: RunRepository): ReplanMove[] {
  const held = (entry.movedPaths ?? []).filter(({ from }) => {
    const [named, path] = repositoryPath(from);
    return named === repository && claims.has(path);
  });
  return held.map((move) => ({ ...move, added: [] }));
}

/**
 * What the pool `context` kept, by repository.
 * @param context the pool's context
 */
function keptFor(context: PoolContext): Map<string, KeptMoves> {
  const found = kept.get(context) ?? new Map<string, KeptMoves>();
  kept.set(context, found);
  return found;
}
