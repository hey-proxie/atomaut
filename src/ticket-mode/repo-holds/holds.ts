// @ts-check
/**
 * The board's hold on a repository (HEY-109): the pure transitions of `queue.repoHolds`, and the one sentence that says why.
 *
 * A REPOSITORY IS HELD WHEN WORK IN IT CANNOT BE PUSHED. After a11ign/agent-org moved to hey-proxie/atomaut the board kept starting that repository's tickets: each did hours of work, failed its push with a 403 and ended in Needs you
 * (A11-310, A11-586, A11-587, A11-588). Three things hold a repository, and a queued run whose repository is held stays queued (`queue.ts`'s `heldForItsOwnReasons`) with the hold's sentence on its card:
 * - `push`: a run's push check (`pool-push-check.ts`) was refused twice for the access reason. A later passing push check, or a person (`release_repo`), clears it.
 * - `transfer`: the clone's origin names a repository GitHub has since moved (`transfer-check.ts`). It clears when the origin names the new repository, or by a person once it does.
 * - `access`: the code host says this board cannot push to the repository (HEY-392, `push-access.ts`), so a run is not started to find out. It clears when the host says it can, or when a push works.
 *
 * A hold is keyed by CLONE KEY, the name every start and plan path already uses (`project-repository.ts`, the host file's `clones`), and lives on the queue like `allowance`, so a restart does not forget it. A run already running is not stopped.
 */
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { Entry, Queue, RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import { isCyclePlanner } from "../queue/waits/queue-cycle.ts";
import type { HeldRepository, RepositoryReason, SettledBy } from "./holds.types.ts";
import { mergedPullOf } from "./merged-pull.ts";

/** Which hold replaces which: one of a higher rank says why the lower one happens, and clears itself when that stops. */
const RANK: Readonly<Record<RepositoryHold["kind"], number>> = { push: 0, transfer: 1, access: 2 };

/**
 * The queue with `repo` held as `hold`. A hold of the same kind that already stands keeps its `since`, so a second refusal does not move when the hold began. A transfer found over a push hold replaces it: it says why the push was refused, and
 * it clears itself once the origin is repointed. A push refusal over a transfer hold changes nothing: nothing could run to pass a push check and clear a push hold that took its place. No push access (HEY-392) replaces both, and
 * neither replaces it. PURE.
 *
 * @param queue the queue to hold the repository on
 * @param repository the clone key of the repository
 * @param hold why it is held
 */
export function holdRepository(queue: Queue, repository: string, hold: RepositoryHold): Queue {
  const standing = queue.repoHolds?.[repository];
  if (standing !== undefined && RANK[hold.kind] < RANK[standing.kind]) return queue;
  const next = standing?.kind === hold.kind ? { ...hold, since: standing.since } : hold;
  const under = standing?.kind === "push" && hold.kind === "access" ? standing : standing?.under;
  if (under !== undefined && next.kind === "access") return { ...queue, repoHolds: { ...queue.repoHolds, [repository]: { ...next, under } } };
  return { ...queue, repoHolds: { ...queue.repoHolds, [repository]: next } };
}

/**
 * The queue with the `kind` holds on each of `repos` released; the same queue when none holds one. PURE.
 *
 * @param queue the queue to release them on
 * @param repos the clone keys to release
 * @param kind the kind of hold to release: a repository held for another reason stays held
 */
export const releaseRepos = (queue: Queue, repos: readonly string[], kind: RepositoryHold["kind"]): Queue => {
  let released = queue;
  for (const repository of repos) if (released.repoHolds?.[repository]?.kind === kind) released = releaseRepository(released, repository);
  return released;
};

/**
 * The queue with no hold on `repo`; the same queue when it held none. The last hold released leaves no `repoHolds` at all. PURE.
 *
 * @param queue the queue to release the repository on
 * @param repository the clone key of the repository
 */
export function releaseRepository(queue: Queue, repository: string): Queue {
  if (queue.repoHolds?.[repository] === undefined) return queue;
  const rest = withoutKeys(queue.repoHolds, repository);
  return Object.keys(rest).length === 0 ? withoutKeys(queue, "repoHolds") : { ...queue, repoHolds: rest };
}


/**
 * The queue with every `push` hold released whose ticket is Done or whose pull request merged (HEY-188); the same queue, the same object, when it releases none. PURE.
 * @param queue the queue to release them on
 */
export const releaseSettledPushHolds = (queue: Queue): Queue =>
  releaseRepos(queue, Object.entries(queue.repoHolds ?? {}).filter(([, hold]) => settledBy(queue, hold) !== undefined).map(([repository]) => repository), "push");

/**
 * Why the `push` hold `hold` is settled on `queue`, or undefined: its `by` names a ticket with an entry that the tracker completed, or one of whose pull requests merged (`mergedPullOf`). A hold with no `by`, one whose ticket has no entry
 * and a `transfer` hold are never settled. PURE.
 * @param queue the queue holding the ticket's entry and log
 * @param hold why the repository is held
 */
export function settledBy(queue: Queue, hold: RepositoryHold): SettledBy | undefined {
  if (hold.kind !== "push" || hold.by === undefined) return undefined;
  const holder = queue.entries.find((entry) => entry.ticket.key === hold.by);
  if (holder === undefined) return undefined;
  if (holder.trackerState === "completed") return "done";
  return mergedPullOf(queue, holder) === undefined ? undefined : "merged";
}

/**
 * The hold's sentence for a queued run whose repository is held, or null: what its card, `/api/health` and the log say of why it stays queued. PURE.
 *
 * @param entry the run
 * @param queue the queue holding the repositories
 */
export const repositoryHoldReason = (entry: Entry, queue: Pick<Queue, "repoHolds">): string | null => repositoryHoldOf(entry, queue)?.reason ?? null;

/**
 * The hold a queued run's repository is under, as its card is sent it: the held repository and the hold's sentence, or undefined for a run whose repository is not held, and for one that is not queued. PURE.
 *
 * @param entry the run
 * @param queue the queue holding the repositories
 */
export function repositoryHoldOf(entry: Entry, queue: Pick<Queue, "repoHolds">): RepositoryReason | undefined {
  const held = entry.phase === "queued" ? heldRepositoryOf(entry, queue) : undefined;
  return held === undefined ? undefined : { repo: held.repo, reason: holdWords(held.repo, held.hold) };
}

/**
 * The first repository `entry` works in that is held, with its hold, or undefined when none is held or none is known. A talk session is a person at the run's terminal, and no hold stops it; nor does one stop the planner's round for a
 * wait cycle, which `queue.ts` starts whatever else holds it; nor a planning run (`plan` set), which makes no worktree and commits and pushes nothing, and is what drops a moved repository from a stale plan (HEY-211). PURE.
 *
 * @param entry the run
 * @param queue the queue holding the repositories
 */
export function heldRepositoryOf(entry: Entry, queue: Pick<Queue, "repoHolds">): HeldRepository | undefined {
  const { repoHolds } = queue;
  if (repoHolds === undefined || isExemptFromHolds(entry)) return undefined;
  const repository = reposOfEntry(entry).find((candidate) => Object.hasOwn(repoHolds, candidate));
  return repository === undefined ? undefined : { repo: repository, hold: repoHolds[repository] };
}

/** Whether no repository hold stops `entry`: a talk session, a planning run (HEY-211) or the planner's round for a wait cycle. PURE. */
export const isExemptFromHolds = (entry: Entry): boolean => entry.talk === true || entry.plan !== undefined || isCyclePlanner(entry);

/**
 * Every repository `entry` is known to work in, in the order they say it: the planner's, its project's, the ones its worker made worktrees in, and the prefixes of the files its plan names. PURE.
 *
 * @param entry the run
 */
export function reposOfEntry(entry: Pick<Entry, "plannedRepo" | "projectRepo" | "repos" | "paths" | "stepPaths">): readonly string[] {
  const named = [entry.plannedRepo, entry.projectRepo, ...entry.repos, ...(entry.paths ?? []).map(repositoryOfPath), ...Object.values(entry.stepPaths ?? {}).flatMap((paths) => paths.map(repositoryOfPath))];
  return [...new Set(named.filter((repository): repository is string => typeof repository === "string" && repository !== ""))];
}

/**
 * The repository of a path a plan names, `<repo>:<path within it>`, or null for one with no prefix. PURE.
 *
 * @param path the plan's path
 */
const repositoryOfPath = (path: string): string | null => {
  const cut = path.indexOf(":");
  return cut > 0 ? path.slice(0, cut) : null;
};

/**
 * The one sentence the card, the health figures and the log say of a hold. PURE.
 *
 * @param repository the clone key of the held repository
 * @param hold why it is held
 */
export function holdWords(repository: string, hold: RepositoryHold): string {
  if (hold.kind === "push") return `${repository} is held: a run's push was refused twice (${hold.reason}); a passing push check or release_repo clears it${hold.by === undefined ? "" : `, and so does ${hold.by} being Done or its pull request merging`}`;
  if (hold.kind === "access") return accessWords(repository, hold);
  const to = hold.movedTo ?? "another owner";
  return `${repository} is held: its origin ${hold.configured ?? "(as configured)"} now redirects to ${to}; move its tickets to the board that owns ${to}, or point the clone's origin at it`;
}

/**
 * {@link holdWords} of an `access` hold: an archived repository (HEY-705) says so, since no access would let the board push there. PURE.
 *
 * @param repository the held key
 * @param hold an `access` hold of it
 */
function accessWords(repository: string, hold: RepositoryHold): string {
  const redirected = hold.movedTo === undefined ? "" : ` (its origin ${hold.configured} now redirects there)`;
  const name = heldName(repository, hold);
  return hold.archived === undefined ? `${repository} is held: this board has no push access to ${name}${redirected}` : `${repository} is held: ${name} is archived, so nothing can be pushed to it${redirected}`;
}

/**
 * The `owner/name` a hold is about: where the repository moved, else the name that was asked about, else the held key. PURE.
 *
 * @param repository the held key
 * @param hold why it is held
 */
export const heldName = (repository: string, hold: RepositoryHold): string => hold.movedTo ?? hold.configured ?? repository;

/**
 * The hold of a clone whose origin names `configured`, which the code host now calls `movedTo`. PURE.
 *
 * @param configured the `owner/name` the origin carries
 * @param movedTo the name the host gave
 * @param since when the hold began
 */
export const transferHold = (configured: string, movedTo: string, since: number): RepositoryHold => ({ kind: "transfer", reason: `${configured} now redirects to ${movedTo}`, since, configured, movedTo });
