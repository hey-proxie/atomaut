// @ts-check
/**
 * The stack a finished run is in when the board holds no record of it, read from where its pull requests merge into (HEY-44): the reading side of the A11-248 restack.
 *
 * A stack made by hand leaves no `stackBase`, so the restack had nothing to go by and said nothing. The board reads such a stack and records none: the member below is held by the run on the queue whose ticket branch is the branch a pull request merges into.
 *
 * The branch is gone from the live read when it is needed: the restack is due once the pull request merges into the default branch again, which GitHub does by itself when the merged branch is deleted, and which A11-106's retarget does otherwise. So the branch a pull request
 * merged into is taken from, in this order: the code host now; what this process read there on an earlier sweep; the member a restack note names, which is still there after a restart; and the run log's `base-merge` events.
 *
 * Only a run the watch would merge a base into is read for (`mergesBase`): a stack nobody recorded gives the board no leave to push to a run a person stopped or one that concluded.
 *
 * No pull request is read by itself for a stack (A11-365). Whether a branch is the repository's default is asked only of one that is neither `main` nor a run's ticket branch, through the board's cached read of the merge flow (A11-291).
 */
import { isUnreadable } from "../../lib/unreadable.ts";
import { doesMergeBase } from "../board-view/pull-status-and-notes/pull-watch.ts";
import { repositorySlugOf } from "../board-view/pull-url.ts";
import { openPulls, pullsOf } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { mergeFlowOf } from "../pool-watch/merge-flow.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { isRestackedNote, memberNamedBy } from "../stacked-pulls/stack-restack.ts";
import type { Below, FoundStacks, LogBaseQuery, MemberBelowQuery, PlacedPullInput, PlacedPulls, StackMember, UnplacedPull } from "./pool-found-stack.types.ts";

/** A read for a pull request's base or files, which no account's own words change, so it names no account as the board's own. */
const NO_ACCOUNT = "";

const NONE: FoundStacks = { members: [], unplaced: [] };

/**
 * The stacks of the finished run `entry` that the board of `context` holds no record of: its open pull requests that sit, or sat, on another run's branch. A repository the run records a stack in (`stackBase`, `stepBase`) has its record, and is not read for.
 */
export async function findStacks(context: PoolContext, entry: Entry): Promise<FoundStacks> {
  if (!doesMergeBase(entry)) return NONE;
  const recorded = new Set([entry.stackBase?.repo, entry.stepBase?.repo]);
  const below = new Map<string, Below>();
  const unrecorded = openPulls(entry).filter((pull) => !recorded.has(pull.repo));
  for (const { url } of unrecorded) {
    const found = await branchBelow(context, entry, url);
    if (found !== undefined) below.set(url, found);
  }
  return matchBases(context.store.get(), entry, below);
}

/** The branch other than the default that the pull request of `entry` at `url` merges into, or merged into before it was moved to the default branch, as `context` can tell; undefined for none. */
async function branchBelow(context: PoolContext, entry: Entry, url: string): Promise<Below | undefined> {
  const feedback = await context.codeHost.readPullFeedback(url, NO_ACCOUNT);
  const live = feedback?.base ?? null;
  const seen = seenBy(context);
  if (live !== null && await isStackBase(context, url, live)) {
    seen.set(url, live);
    return { branch: live };
  }
  const logged = live === null ? undefined : logBaseOf(context.store.get(), entry.ticket.key, { url, defaultBranch: live });
  const branch = seen.get(url) ?? notedBranchOf(context.store.get(), entry, url) ?? logged;
  return branch === undefined || isDoneWith(context.store.get(), entry.retargets?.[url], branch) ? undefined : { branch, moved: true };
}

/** Whether a pull request moved off `branch` needs nothing more said: `note` says it was restacked, and no run in `queue` is on the branch any more, its card dismissed. PURE. */
const isDoneWith = (queue: Queue, note: string | undefined, branch: string): boolean => isRestackedNote(note ?? "") && !doesHoldBranch(queue, branch);

/** Whether a run `queue` holds is on `branch`. PURE. */
const doesHoldBranch = (queue: Queue, branch: string): boolean => queue.entries.some((run) => run.ticket.branch === branch);

/** The branch other than the default one that this process last saw each pull request merge into, by the pull request's address. */
const SEEN = new WeakMap<PoolContext, Map<string, string>>();

/** What {@link SEEN} holds for the pool `context`. */
function seenBy(context: PoolContext): Map<string, string> {
  const kept = SEEN.get(context) ?? new Map<string, string>();
  SEEN.set(context, kept);
  return kept;
}

/** Whether `branch`, which `url` merges into, is one a pull request can be stacked on: a ticket branch of a run `context` holds is, the default branch is not, and one the board cannot tell apart from the default branch is taken for it. */
async function isStackBase(context: PoolContext, url: string, branch: string): Promise<boolean> {
  if (branch === "main") return false;
  if (doesHoldBranch(context.store.get(), branch)) return true;
  const flow = await mergeFlowOf(context, repositoryOf(url));
  const defaultBranch = flow === undefined || isUnreadable(flow) ? undefined : flow.defaultBranch;
  return defaultBranch !== undefined && defaultBranch !== branch;
}

/** The `owner/name` of the pull request at `url`, or `url` itself when it is no pull request's address. PURE. */
const repositoryOf = (url: string): string => repositorySlugOf(url) ?? url;

/** The ticket branch of the run in `queue` that holds the member a restack note of `entry` about `url` names, or undefined when it has no such note or that run is not there. PURE. */
function notedBranchOf(queue: Queue, entry: Entry, url: string): string | undefined {
  const note = entry.retargets?.[url];
  const below = note === undefined ? null : memberNamedBy(note, url);
  return below === null ? undefined : queue.entries.find((run) => pullsOf(run).some((pull) => pull.url === below))?.ticket.branch;
}

/** The branch other than `defaultBranch` in the newest `base-merge` event the run log of `key` in `queue` holds for `url`, or undefined when there is none. PURE. */
export function logBaseOf(queue: Queue, key: string, { url, defaultBranch }: Readonly<LogBaseQuery>): string | undefined {
  return logOf(queue, key).flatMap((event) => mergedFrom(event, url)).findLast((branch) => branch !== defaultBranch);
}

/** The branch a `base-merge` `event` of the pull request at `url` names, and nothing for any other event. PURE. */
function mergedFrom(event: RunEvent, url: string): string[] {
  if (event.kind !== "base-merge" || event.url !== url) return [];
  return event.base === null ? [] : [event.base];
}

/** Each open pull request of `entry` that `bases` gives a branch below, placed on the run of `queue` whose ticket branch it is (its own included) and that holds another pull request in the same repository, or unplaced when there is none. PURE. */
export function matchBases(queue: Queue, entry: Entry, bases: ReadonlyMap<string, Below>): FoundStacks {
  const found: PlacedPulls = { members: [], unplaced: [] };
  for (const pull of openPulls(entry)) {
    const base = bases.get(pull.url);
    if (base !== undefined) placeOn(found, queue, { url: pull.url, repo: pull.repo, base });
  }
  return found;
}

/**
 * Adds the pull request at `url` in `repo`, which sits on `base`, to `found` as a member of the run of `queue` whose branch it is, or as unplaced when there is none.
 */
function placeOn(found: PlacedPulls, queue: Queue, { url, repo, base }: Readonly<PlacedPullInput>): void {
  const member = memberBelow(queue, { url, repo, branch: base.branch });
  if (member === undefined) found.unplaced.push({ url, ...base });
  else found.members.push({ url, branch: base.branch, ...member });
}

/** The run of `queue` on `branch` that holds a pull request of `repo` other than the one at `url`, with those pull requests, or undefined when there is none. PURE. */
function memberBelow(queue: Queue, { url, repo, branch }: Readonly<MemberBelowQuery>): Pick<StackMember, "key" | "candidates"> | undefined {
  const onBranch = queue.entries.filter((run) => run.ticket.branch === branch);
  return onBranch.map((run) => ({ key: run.ticket.key, candidates: otherPullsIn(run, repo, url) })).find(({ candidates }) => candidates.length > 0);
}

/** The addresses of the pull requests of `run` in `repository`, the one at `url` aside. PURE. */
const otherPullsIn = (run: Entry, repository: string, url: string): string[] => pullsOf(run).filter((pull) => pull.repo === repository && pull.url !== url).map((pull) => pull.url);

/** Says in the log why each pull request in `unplaced`, of the run `key`, is left as it is, once for each pull request and branch that `context` has not said it for. */
export function sayUnplaced(context: PoolContext, key: string, unplaced: readonly UnplacedPull[]): void {
  for (const pull of unplaced) sayOnce(context, key, pull);
}

/** {@link sayUnplaced} for the one `pull` of the run `key`, as `context` remembers what it said. */
function sayOnce(context: PoolContext, key: string, pull: UnplacedPull): void {
  const said = `${key}:${pull.url}:${pull.branch}`;
  if (context.restackSaid.has(said)) return;
  log(`${key}: ${whyLeft(pull)}`);
  context.restackSaid.add(said);
}

/** Why the pull request at `url`, on `branch`, or `moved` off it, is left as it is. PURE. */
function whyLeft({ url, branch, moved }: UnplacedPull): string {
  const number = `#${url.split("/").at(-1)}`;
  if (moved === true) return `${number} merged into ${branch} before it was moved to the default branch, and ${branch} is the branch of no pull request on the board, so ${number} is left as it is`;
  return `${number} merges into ${branch}, which is the branch of no pull request on the board, so ${number} is left as it is when that branch's pull request merges`;
}

/**
 * Whether another open pull request a run of `context` holds, in the repository of `url`, merges into the branch of `entry`, recorded as stacked on it or not: one of `entry`'s own counts. One that cannot be read may, and is said once: the caller closes the
 * pull request at `url` on this answer, which the next sweep does not undo.
 */
export async function isBaseOfAnother(context: PoolContext, entry: Entry, url: string): Promise<boolean> {
  const others = context.store.get().entries.flatMap((run) => openPulls(run)).filter((pull) => pull.url !== url && repositoryOf(pull.url) === repositoryOf(url));
  for (const other of others) {
    if (await isMergingInto(context, other.url, entry.ticket.branch)) return true;
  }
  return false;
}

/** Whether the pull request at `url` is open and merges into `branch`, or `context` cannot read it. */
async function isMergingInto(context: PoolContext, url: string, branch: string): Promise<boolean> {
  context.codeHost.refreshPull?.(url);
  const read = await context.codeHost.readPullFeedback(url, NO_ACCOUNT);
  const key = `merges-into ${url} ${branch}`;
  if (read !== null) {
    readAnswered(context, key);
    return read.state === "open" && read.base === branch;
  }
  readMissed(context, { key, service: "github", words: `${url} could not be read, so no pull request on ${branch} is closed as empty: it may merge into that branch`, undone: "empty stacked pull requests are not closed" });
  return true;
}

