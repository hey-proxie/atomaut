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
import { mergesBase } from "./board-view/pull-status-and-notes.ts";
import { openPulls, pullsOf } from "./board-view/view-types-and-filters.ts";
import type { PoolContext } from "./pool-context.ts";
import { log } from "./pool-state.ts";
import { mergeFlowOf } from "./pool-watch.ts";
import type { Entry, Queue } from "./queue/queue-entries-and-outcomes.ts";
import { logOf, type RunEvent } from "./queue/run-log.ts";
import { isRestackedNote, memberNamedBy } from "./stack-restack.ts";

/** A read for a pull request's base or files, which no account's own words change, so it names no account as the board's own. */
const NO_ACCOUNT = "";

/** An open pull request of a stack: its address, the ticket of the member below it, and that ticket's pull requests in the same repository, one of which is the member it is stacked on. */
export type StackMember = Readonly<{ url: string; key: string; candidates: readonly string[] }>;

/** A {@link StackMember} the board found, with the branch of the member below. */
export type FoundMember = StackMember & Readonly<{ branch: string }>;

/** An open pull request that merges into a branch of no run on the queue, or, once `moved` to the default branch, merged into one. */
export type UnplacedPull = Readonly<{ url: string; branch: string; moved?: true }>;

export type FoundStacks = Readonly<{ members: readonly FoundMember[]; unplaced: readonly UnplacedPull[] }>;

const NONE: FoundStacks = { members: [], unplaced: [] };

/** The branch below a pull request, and whether it was `moved` off it to the default branch. */
type Below = Readonly<{ branch: string; moved?: true }>;

/**
 * The stacks of the finished run `entry` that the board of `ctx` holds no record of: its open pull requests that sit, or sat, on another run's branch. A repository the run records a stack in (`stackBase`, `stepBase`) has its record, and is not read for.
 */
export async function findStacks(ctx: PoolContext, entry: Entry): Promise<FoundStacks> {
  if (!mergesBase(entry)) return NONE;
  const recorded = new Set([entry.stackBase?.repo, entry.stepBase?.repo]);
  const below = new Map<string, Below>();
  for (const { url } of openPulls(entry).filter((pull) => !recorded.has(pull.repo))) {
    const found = await branchBelow(ctx, entry, url);
    if (found !== undefined) below.set(url, found);
  }
  const { members, unplaced } = matchBases(ctx.store.get(), entry, new Map([...below].map(([url, { branch }]) => [url, branch])));
  return { members, unplaced: unplaced.map((pull) => ({ ...pull, ...(below.get(pull.url)?.moved === true ? { moved: true as const } : {}) })) };
}

/** The branch other than the default that the pull request of `entry` at `url` merges into, or merged into before it was moved to the default branch, as `ctx` can tell; undefined for none. */
async function branchBelow(ctx: PoolContext, entry: Entry, url: string): Promise<Below | undefined> {
  const live = (await ctx.codeHost.readPullFeedback(url, NO_ACCOUNT))?.base ?? null;
  const seen = seenBy(ctx);
  if (live !== null && await isStackBase(ctx, url, live)) {
    seen.set(url, live);
    return { branch: live };
  }
  const logged = live === null ? undefined : logBaseOf(ctx.store.get(), entry.ticket.key, { url, defaultBranch: live });
  const branch = seen.get(url) ?? notedBranchOf(ctx.store.get(), entry, url) ?? logged;
  return branch === undefined || isDoneWith(ctx.store.get(), entry.retargets?.[url], branch) ? undefined : { branch, moved: true };
}

/** Whether a pull request moved off `branch` needs nothing more said: `note` says it was restacked, and no run in `queue` is on the branch any more, its card dismissed. PURE. */
const isDoneWith = (queue: Queue, note: string | undefined, branch: string): boolean => isRestackedNote(note ?? "") && !holdsBranch(queue, branch);

/** Whether a run `queue` holds is on `branch`. PURE. */
const holdsBranch = (queue: Queue, branch: string): boolean => queue.entries.some((run) => run.ticket.branch === branch);

/** The branch other than the default one that this process last saw each pull request merge into, by the pull request's address. */
const SEEN = new WeakMap<PoolContext, Map<string, string>>();

/** What {@link SEEN} holds for the pool `ctx`. */
function seenBy(ctx: PoolContext): Map<string, string> {
  const kept = SEEN.get(ctx) ?? new Map<string, string>();
  SEEN.set(ctx, kept);
  return kept;
}

/** Whether `branch`, which `url` merges into, is one a pull request can be stacked on: a ticket branch of a run `ctx` holds is, the default branch is not, and one the board cannot tell apart from the default branch is taken for it. */
async function isStackBase(ctx: PoolContext, url: string, branch: string): Promise<boolean> {
  if (branch === "main") return false;
  if (holdsBranch(ctx.store.get(), branch)) return true;
  const defaultBranch = (await mergeFlowOf(ctx, repositoryOf(url)))?.defaultBranch;
  return defaultBranch !== undefined && defaultBranch !== branch;
}

/** The `owner/name` of the pull request at `url`, or `url` itself when it is no pull request's address. PURE. */
const repositoryOf = (url: string): string => /github\.com\/([^/]+\/[^/]+)\/pull\//.exec(url)?.[1] ?? url;

/** The ticket branch of the run in `queue` that holds the member a restack note of `entry` about `url` names, or undefined when it has no such note or that run is not there. PURE. */
function notedBranchOf(queue: Queue, entry: Entry, url: string): string | undefined {
  const note = entry.retargets?.[url];
  const below = note === undefined ? null : memberNamedBy(note, url);
  return below === null ? undefined : queue.entries.find((run) => pullsOf(run).some((pull) => pull.url === below))?.ticket.branch;
}

/** The branch other than `defaultBranch` in the newest `base-merge` event the run log of `key` in `queue` holds for `url`, or undefined when there is none. PURE. */
export function logBaseOf(queue: Queue, key: string, { url, defaultBranch }: Readonly<{ url: string; defaultBranch: string }>): string | undefined {
  return logOf(queue, key).flatMap((event) => mergedFrom(event, url)).filter((branch) => branch !== defaultBranch).at(-1);
}

/** The branch a `base-merge` `event` of the pull request at `url` names, and nothing for any other event. PURE. */
function mergedFrom(event: RunEvent, url: string): string[] {
  if (event.kind !== "base-merge" || event.url !== url) return [];
  return event.base === null ? [] : [event.base];
}

/** Each open pull request of `entry` that `bases` gives a branch, placed on the run of `queue` whose ticket branch it is (its own included) and that holds another pull request in the same repository, or unplaced when there is none. PURE. */
export function matchBases(queue: Queue, entry: Entry, bases: ReadonlyMap<string, string>): FoundStacks {
  const placed = openPulls(entry).flatMap(({ url, repo }) => {
    const branch = bases.get(url);
    return branch === undefined ? [] : [{ url, branch, below: memberBelow(queue, { url, repo, branch }) }];
  });
  return {
    members: placed.flatMap(({ url, branch, below }) => (below === undefined ? [] : [{ url, branch, ...below }])),
    unplaced: placed.flatMap(({ url, branch, below }) => (below === undefined ? [{ url, branch }] : [])),
  };
}

/** The run of `queue` on `branch` that holds a pull request of `repo` other than the one at `url`, with those pull requests, or undefined when there is none. PURE. */
function memberBelow(queue: Queue, { url, repo, branch }: Readonly<{ url: string; repo: string; branch: string }>): Pick<StackMember, "key" | "candidates"> | undefined {
  const onBranch = queue.entries.filter((run) => run.ticket.branch === branch);
  return onBranch.map((run) => ({ key: run.ticket.key, candidates: otherPullsIn(run, repo, url) })).find(({ candidates }) => candidates.length > 0);
}

/** The addresses of the pull requests of `run` in `repo`, the one at `url` aside. PURE. */
const otherPullsIn = (run: Entry, repo: string, url: string): string[] => pullsOf(run).filter((pull) => pull.repo === repo && pull.url !== url).map((pull) => pull.url);

/** Says in the log why each pull request in `unplaced`, of the run `key`, is left as it is, once for each pull request and branch that `ctx` has not said it for. */
export function sayUnplaced(ctx: PoolContext, key: string, unplaced: readonly UnplacedPull[]): void {
  for (const pull of unplaced) sayOnce(ctx, key, pull);
}

/** {@link sayUnplaced} for the one `pull` of the run `key`, as `ctx` remembers what it said. */
function sayOnce(ctx: PoolContext, key: string, pull: UnplacedPull): void {
  const said = `${key}:${pull.url}:${pull.branch}`;
  if (ctx.restackSaid.has(said)) return;
  log(`${key}: ${whyLeft(pull)}`);
  ctx.restackSaid.add(said);
}

/** Why the pull request at `url`, on `branch`, or `moved` off it, is left as it is. PURE. */
function whyLeft({ url, branch, moved }: UnplacedPull): string {
  const number = `#${url.split("/").at(-1)}`;
  if (moved === true) return `${number} merged into ${branch} before it was moved to the default branch, and ${branch} is the branch of no pull request on the board, so ${number} is left as it is`;
  return `${number} merges into ${branch}, which is the branch of no pull request on the board, so ${number} is left as it is when that branch's pull request merges`;
}

/**
 * Whether another open pull request a run of `ctx` holds, in the repository of `url`, merges into the branch of `entry`, recorded as stacked on it or not: one of `entry`'s own counts. One that cannot be read may, and is said once: the caller closes the
 * pull request at `url` on this answer, which the next sweep does not undo.
 */
export async function isBaseOfAnother(ctx: PoolContext, entry: Entry, url: string): Promise<boolean> {
  const others = ctx.store.get().entries.flatMap((run) => openPulls(run)).filter((pull) => pull.url !== url && repositoryOf(pull.url) === repositoryOf(url));
  for (const other of others) {
    if (await mayMergeInto(ctx, other.url, entry.ticket.branch)) return true;
  }
  return false;
}

/** Whether the pull request at `url` is open and merges into `branch`, or `ctx` cannot read it. */
async function mayMergeInto(ctx: PoolContext, url: string, branch: string): Promise<boolean> {
  const read = await ctx.codeHost.readPullFeedback(url, NO_ACCOUNT);
  if (read === null) return sayUnreadable(ctx, url, branch);
  return read.state === "open" && read.base === branch;
}

/** Says once for `ctx` that the pull request at `url` cannot be read, so no member on `branch` is closed. @returns true, the answer of {@link mayMergeInto} for it. */
function sayUnreadable(ctx: PoolContext, url: string, branch: string): true {
  const said = `unreadable:${url}:${branch}`;
  if (!ctx.restackSaid.has(said)) log(`${url} could not be read, so no pull request on ${branch} is closed as empty: it may merge into that branch`);
  ctx.restackSaid.add(said);
  return true;
}
