// @ts-check
import type { HostRepository } from "../../plugins/contracts/code-host.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import { isCapPlanner } from "../queue/queue-cap.ts";
import { repositoryOf } from "../board-view/pull-status-and-notes.ts";
import { hostFilePath } from "../settings/settings.ts";
import { isPlanning, log, messageOf } from "../pool/pool-state.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { canCloneOrganisation, NOT_PICKED_WORDS } from "../worktree-ready/clone-organisation.ts";
import type { OrgReading } from "../worktree-ready/org-repos.types.ts";
import { cloneKeyOf, ensureCloned, namedIn, readOrganisationAsync, unclonedOf } from "../worktree-ready/org-repos.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { SweptOrganisation } from "./pool-org-repos.types.ts";
import { untilStop } from "../pool/board-stop.ts";

/** How much of a worker's `where` the log quotes. */
const LOGGED_WHERE_CHARS = 80;

/**
 * The most times the board moves one run to the repository its worker named. A worker sent back by the next worker would otherwise go round for ever, one run each time.
 */
export const REROUTE_LIMIT = 2;

/**
 * How many times the board has moved the run of `entry` already: the `rerouted` events of its ticket's log.
 * @param context the pool's context, whose store holds the log
 * @param entry the run whose ticket's log is counted
 */
const movesOf = (context: PoolContext, entry: Entry): number => logOf(context.store.get(), entry.ticket.key).filter((event) => event.kind === "requeued" && event.why === "rerouted").length;

/**
 * Whether the board may move a run that ended `wrong-repo`: a worker's own work run that is still running (a finished run whose unreadable outcome was corrected has no worker to end), not a review round, a talk session or a
 * planner's.
 * @param context the pool's context, which says what each run is
 * @param entry the run the board may move
 */
export const isMovable = (context: PoolContext, entry: Entry): boolean =>
  entry.phase === "running" && entry.review === undefined && entry.talk !== true && !isPlanning(context, entry) && !isCapPlanner(entry) && entry.standoff?.stage !== "planner";

/**
 * The repository the board moves `entry` to for its `wrong-repo`, or null when the run stays a person's: the run is not one {@link isMovable} allows, `where` names no repository of the organisation, or it names the one the run is placed in
 * already (a worker sent back where it started would go round for ever). A run that is not {@link isMovable} is answered without asking the code host, so it ends in the same pass as any other outcome.
 * @param context the pool's context, with its settings and code host
 * @param entry the run that ended `wrong-repo`
 * @param where the worker's sentence naming the repository
 */
export async function wrongRepositoryTarget(context: PoolContext, entry: Entry, where: string): Promise<HostRepository | null> {
  if (!isMovable(context, entry)) return null;
  const named = await organisationRepositoryNamed(context, where);
  if (named === null) return null;
  const held = cloneKeyOf(named, context.settings.clones, context.codeHost);
  if (held !== null && held === repositoryOf(entry)) return null;
  if (movesOf(context, entry) >= REROUTE_LIMIT) {
    log(`${entry.ticket.key} ended wrong-repo naming ${named.fullName}, but the board has moved it ${REROUTE_LIMIT} times already, so it is a person's`);
    return null;
  }
  return named;
}

/**
 * The live repository of the organisation a `wrong-repo` outcome's `where` names, or null: it names none, the repository is archived or outside the organisation, or the organisation cannot be listed (said in the log). `where` is a worker's
 * sentence (`acme/corpus: the code lives there`), read by its first word. Nothing is cloned.
 * @param context the pool's context, with its settings and code host
 * @param where the worker's sentence naming the repository
 */
export async function organisationRepositoryNamed(context: PoolContext, where: string): Promise<HostRepository | null> {
  const organisation = await organisationOf(context);
  if ("unreadable" in organisation) {
    log(`a wrong-repo naming ${JSON.stringify(where.slice(0, LOGGED_WHERE_CHARS))} was not moved: ${organisation.unreadable}`);
    return null;
  }
  return namedIn(where, { live: organisation.repositories, clones: context.settings.clones, codeHost: context.codeHost });
}

/**
 * The organisation's live repositories as the code host lists them now, or why it could not, without holding the board thread's loop while the code host lists. Never rejects.
 * @param context the pool's context, with its settings and code host
 */
export async function organisationOf(context: PoolContext): Promise<OrgReading> {
  try {
    return await readOrganisationAsync(context.settings.clones, context.codeHost);
  } catch (error) {
    return { unreadable: messageOf(error).split("\n", 1)[0] };
  }
}

/**
 * The key of the clone of `repository`, cloned first when there is none; null, with the reason in the log, when it cannot be cloned.
 * @param context the pool's context, with its settings and code host
 * @param repository the repository to have a clone of
 */
export async function cloneOrNull(context: PoolContext, repository: HostRepository): Promise<string | null> {
  try {
    return await cloneOnDemand(context, repository);
  } catch (error) {
    log(`${repository.fullName} is in the organisation but could not be cloned: ${messageOf(error).split("\n", 1)[0]}`);
    return null;
  }
}

/**
 * The key the host file holds `repository` under, cloned first when it holds none: one clone at a time for each repository, so a plan and a worker that name it together wait on the same clone. THROWS with the reason when it cannot be cloned. The
 * clones record is the settings' own (`settings.clones`), which this is the one writer of: every reader of the settings sees the new clone at once.
 * Every caller is the board acting on a plan, a worker or its own sweep, so with `tickets.cloneOrganisation` off a repository with no clone is refused, not cloned ({@link NOT_PICKED_WORDS}).
 * @param context the pool's context, with its settings, cloning set and git
 * @param repository the repository to have a clone of
 */
export function cloneOnDemand(context: PoolContext, repository: HostRepository): Promise<string> {
  const under = cloneKeyOf(repository, context.settings.clones, context.codeHost);
  if (under !== null) return Promise.resolve(under);
  if (!canCloneOrganisation(context)) return Promise.reject(new Error(NOT_PICKED_WORDS));
  return context.cloning.get(repository.fullName) ?? startClone(context, repository);
}

/**
 * Starts the clone of `repository`, which `context` holds as running until it ends, and resolves with the key it is recorded under.
 * @param context the pool's context, which holds the clone as running until it ends
 * @param repository the repository to clone
 */
function startClone(context: PoolContext, repository: HostRepository): Promise<string> {
  const { cloning, codeHost, git, settings } = context;
  const made = ensureCloned(repository, { clones: settings.clones, recordClone: (key, path) => { (settings.clones as Record<string, string>)[key] = path; }, hostFile: context.hostFile ?? hostFilePath(), codeHost, git })
    // eslint-disable-next-line unicorn/prefer-await -- the clone is recorded as running at once, and an async rewrite would settle a turn later than the sweep expects
    .then((key) => { log(`cloned ${repository.fullName} to ${settings.clones[key]}, and recorded it in the host file's clones as ${key}`); return key; })
    // eslint-disable-next-line unicorn/prefer-await -- the same chain: the clone leaves the running map when it ends, in the same turn as its result
    .finally(() => { cloning.delete(repository.fullName); });
  cloning.set(repository.fullName, made);
  return made;
}

/**
 * How long the clone sweep believes the organisation's list (A11-377). Listing it is a `gh repo list` for each owner, synchronous as the code host's reads were, and the sweep runs every few minutes, so each sweep held the
 * board's loop for a second or more (A11-282 made the listing asynchronous too, so a list read now holds nothing). A repository made since is cloned within this long; a plan or a worker that names one reads the list fresh.
 */
export const ORGANISATION_SWEEP_MS = 15 * 60_000;

const swept = new WeakMap<PoolContext, SweptOrganisation>();

/**
 * With `tickets.cloneOrganisation` on, clones every live repository of the organisation this machine has no clone of, one at a time, and not while another sweep is cloning. A failure is said and the rest are still tried. Off, the code host is not
 * asked anything. Resolves with how many were cloned; never rejects.
 * @param context the pool's context, with its settings, code host and clone sweep
 */
export async function cloneMissing(context: PoolContext): Promise<number> {
  return canCloneOrganisation(context) ? context.cloneSweep.runAlone(0, () => cloneUncloned(context)) : 0;
}

/**
 * One clone sweep of `context`, for {@link cloneMissing}: clones each repository of the organisation this machine has none of. Resolves with how many were cloned.
 * @param context the pool's context, with its settings and code host
 */
async function cloneUncloned(context: PoolContext): Promise<number> {
  const organisation = await sweptOrganisation(context);
  if ("unreadable" in organisation) {
    log(`the organisation's repositories were not cloned: ${organisation.unreadable}`);
    return 0;
  }
  let cloned = 0;
  const pending = untilStop(unclonedOf(organisation.repositories, context.settings.clones, context.codeHost));
  for (const repository of pending) if (await cloneSaying(context, repository)) cloned++;
  return cloned;
}

/**
 * Clones `repository` as `context` clones on demand, and says so when it cannot. Resolves with whether it was cloned; never rejects.
 * @param context the pool's context, which clones on demand
 * @param repository the repository to clone
 */
async function cloneSaying(context: PoolContext, repository: HostRepository): Promise<boolean> {
  const clone = await attemptAsync(() => cloneOnDemand(context, repository));
  if (!clone.ok) log(`${repository.fullName} could not be cloned: ${messageOf(clone.error).split("\n", 1)[0]}`);
  return clone.ok;
}

/**
 * The organisation's list for the clone sweep: the one read within {@link ORGANISATION_SWEEP_MS}, else read now. A list that could not be read is not kept, so the next sweep asks again.
 * @param context the pool's context, whose sweep keeps the list it last read
 */
async function sweptOrganisation(context: PoolContext): Promise<OrgReading> {
  const held = swept.get(context);
  if (held !== undefined && context.now() - held.at < ORGANISATION_SWEEP_MS) return { repositories: held.repositories };
  const read = await organisationOf(context);
  if ("repositories" in read) swept.set(context, { at: context.now(), repositories: read.repositories });
  return read;
}

/**
 * The names of the organisation's live repositories this machine holds no clone of, for a planner's brief; none, unasked, with `tickets.cloneOrganisation` off, and none when the organisation cannot be listed (the brief then offers the clones alone). The list is the clone sweep's, read
 * within {@link ORGANISATION_SWEEP_MS}: a brief is written at every plan's start, and a `gh repo list` for each owner held the board's loop for a second each time. A repository made since is offered at the next sweep.
 * @param context the pool's context, with its settings and code host
 */
export async function unclonedNames(context: PoolContext): Promise<readonly string[]> {
  if (!canCloneOrganisation(context)) return [];
  const organisation = await sweptOrganisation(context);
  return "unreadable" in organisation ? [] : unclonedOf(organisation.repositories, context.settings.clones, context.codeHost).map(({ name }) => name);
}
