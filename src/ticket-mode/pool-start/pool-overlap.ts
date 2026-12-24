// @ts-check
/**
 * The overlap hold decides from the queue alone, since a live read never gates a start, so everything it reads is recorded beside each pass.
 */
import { repoOf } from "../board-view/waits-on.ts";
import { overlapHits } from "../board-view/overlap-hold.ts";
import { blockingHits } from "../board-view/overlap-stack.ts";
import { READ_RETRY_MS } from "../queue/start-reads.ts";
import { dropSettledOverlapStacks, recordOverlapStack, recordCommittedFiles, recordPushedHeads, recordRegionPaths, sameList } from "../queue/queue-overlap-stack.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { isPlanning, log, messageOf, runPlace, update } from "../pool/pool-state.ts";
import { worktreesIn } from "../pool/pool-paths.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import type { Git } from "../worktree-ready/worktree.ts";
import { regionClaimsOf } from "../plan-claims/region-claims.ts";
import { remoteHead } from "../stacked-pulls/stack-rebase.ts";
import { DEFAULT_BRANCH_REFS, declaredPaths } from "../generated-files/read.ts";
import { withinTime } from "../../install/time-limit.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { join } from "node:path";

/**
 * Whether a run is queued, or at work. PURE.
 * @param entry the run asked about
 */
const isQueuedOrLive = (entry: Entry): boolean => entry.phase === "queued" || entry.phase === "starting" || entry.phase === "running";

/**
 * What a pass does before it chooses what to start (A11-374): reads the Region of each queued and live run that has none from the ticket text the board holds (`noteRegion` keeps it current whenever the tracker is read), and clears the overlap stacks whose base
 * is done. No read is made, so no pass waits for one. Only a run whose Region was never read is given one from its queued ticket text, since the board's later reads of the tracker (`followTicketTexts`) are newer than it.
 * @param ctx the pool's context, with its store and settings
 */
export function followOverlaps(ctx: PoolContext): void {
  const { entries } = ctx.store.get();
  for (const entry of entries) if (entry.regionPaths === undefined && isQueuedOrLive(entry)) noteRegion(ctx, entry.ticket.key, entry.ticket.description);
  const next = dropSettledOverlapStacks(stampUncontested(ctx, ctx.store.get()));
  if (next !== ctx.store.get()) update(ctx, () => next);
}

/**
 * Stamp each run of `queue` with the files its repositories declare generated (A11-558), as the board last read them for the pool `ctx` (`generated-files/read.ts`), and with the board's `tickets.neverHold` (HEY-319), so the overlap hold,
 * which reads the queue alone, leaves both out of every claim. A repository whose declaration is missing, refused or unread has no files, and a run holding a list from before drops it: every file counts then.
 * @param ctx the pool's context, with its settings and the generated files it has read
 * @param queue the queue whose runs are stamped
 */
const stampUncontested = (ctx: PoolContext, queue: Queue): Queue =>
  stampList(stampList(queue, "generated", declaredPaths(ctx)), "neverHold", ctx.settings.neverHold ?? []);

/**
 * `queue` with `list` as each run's `field`. A run whose list is already that one is left as it is, so nothing is written when nothing changed. PURE.
 * @param queue the queue whose runs are stamped
 * @param field the run field the list is stored under
 * @param list the paths to store
 */
function stampList(queue: Queue, field: "generated" | "neverHold", list: readonly string[]): Queue {
  const stamped = queue.entries.map((entry) => (sameList(entry[field] ?? [], list) ? entry : withList(entry, field, list)));
  return stamped.some((entry, at) => entry !== queue.entries[at]) ? { ...queue, entries: stamped } : queue;
}

/**
 * The run `entry` with `list` as its `field`, or without the field when the list is empty. PURE.
 * @param entry the run to change
 * @param field the run field the list is stored under
 * @param list the paths to store
 */
function withList(entry: Entry, field: "generated" | "neverHold", list: readonly string[]): Entry {
  const rest = withoutKeys(entry, field);
  return list.length === 0 ? rest : { ...rest, [field]: list };
}

/**
 * Record the Region of `description` on the run `key`, when it is not the one the run holds. Nothing is written for a run that is gone or holds it already. A ticket stored on the queue before its text was read has no description, so it names no Region.
 * @param ctx the pool's context, with its store and settings
 * @param key the ticket key of the run
 * @param description the ticket's description, as the board holds it
 */
export function noteRegion(ctx: PoolContext, key: string, description: string): void {
  const entry = ctx.store.get().entries.find((each) => each.ticket.key === key);
  if (entry === undefined || !isQueuedOrLive(entry)) return;
  const paths = regionClaimsOf(description ?? "", Object.keys(ctx.settings.clones));
  if (!sameList(entry.regionPaths, paths)) update(ctx, (queue) => recordRegionPaths(queue, key, paths));
}

/**
 * Record the run each of `starts` stacks on, before its worker is prepared: the brief reads it (`stackedOn`).
 * @param ctx the pool's context, with its store
 * @param starts the runs about to start
 */
export function recordStacks(ctx: PoolContext, starts: readonly Entry[]): void {
  for (const { ticket, overlapStack } of starts) if (overlapStack !== undefined) update(ctx, (queue) => recordOverlapStack(queue, ticket.key, overlapStack));
}

/** When the branches of the runs at work were last asked for, by pool: a remote that cannot say is not asked on every pass, since a read that ends wakes the pass that asks again. */
const branchesAskedAt = new WeakMap<object, number>();

/**
 * The runs whose own branch the board is to read now (A11-374): a run at work in a repository this machine has, with no branch read as pushed yet, that a queued run waits for to push one (`blockingHits`). Asked for at most once in {@link READ_RETRY_MS},
 * and the time is taken here, as the read is begun.
 * @param ctx the pool's context, with its store and clock
 */
export function takeBranchesToRead(ctx: PoolContext): Entry[] {
  const { entries } = ctx.store.get();
  const asked = branchesAskedAt.get(ctx.store);
  if (asked !== undefined && ctx.now() - asked < READ_RETRY_MS) return [];
  const waitedFor = new Set(entries.filter((entry) => entry.phase === "queued").flatMap((entry) => blockingHits(entry, overlapHits(entry, entries)).map(({ holder }) => holder.ticket.key)));
  const runs = entries.filter((entry) => waitedFor.has(entry.ticket.key) && isBranchToRead(ctx, entry));
  if (runs.length > 0) branchesAskedAt.set(ctx.store, ctx.now());
  return runs;
}

/**
 * Whether the branch of `entry` is to be read: it is at work (not planning), its repository is cloned here, and it was not read as pushed yet. PURE.
 * @param ctx the pool's context, with its settings
 * @param entry the run asked about
 */
function isBranchToRead(ctx: PoolContext, entry: Entry): boolean {
  const repo = repoOf(entry);
  const atWork = (entry.phase === "starting" || entry.phase === "running") && entry.plan === undefined;
  return atWork && entry.pushed === undefined && repo !== null && ctx.settings.clones[repo] !== undefined;
}

/**
 * Record which of the branches of `runs` are pushed, and at what commit: `git ls-remote` of each in the clone of its repository, all at once and each given `ctx.readMs` (A11-359), so a remote that never answers costs the pass one wait. A branch not pushed
 * records nothing, and is read again once {@link READ_RETRY_MS} has passed ({@link takeBranchesToRead}). A failed or late read is logged once for the run and records nothing. Never throws. A queued run that overlaps a live run builds on that run's branch while it has no pull request, so the commit the branch is at is recorded.
 * @param ctx the pool's context, with its git, clones, clock and read limit
 * @param runs the runs whose branches are read
 */
export async function readPushedHeads(ctx: PoolContext, runs: readonly Entry[]): Promise<void> {
  const found = await Promise.all(runs.map((run) => readPushedHead(ctx, run)));
  const pushed = new Map(found.filter((each) => each !== null));
  if (pushed.size > 0) update(ctx, (queue) => recordPushedHeads(queue, pushed));
}

async function readPushedHead(ctx: PoolContext, run: Entry) {
  const repo = repoOf(run) ?? "";
  try {
    const head = await withinTime(ctx.readMs, `the remote's read of ${run.ticket.branch}`, remoteHead(ctx.git, ctx.settings.clones[repo], run.ticket.branch));
    return head === null ? null : ([run.ticket.key, { repo, head }] as const);
  } catch (err) {
    notePushedReadFailure(ctx, run, err);
    return null;
  }
}

function notePushedReadFailure(ctx: PoolContext, run: Entry, err: unknown): void {
  if (!ctx.recordSaid.has(`pushed:${run.ticket.key}`)) log(`${run.ticket.key}: the remote could not say whether ${run.ticket.branch} is pushed: ${messageOf(err)}`);
  ctx.recordSaid.add(`pushed:${run.ticket.key}`);
}

/** When the worktrees of the runs at work were last read, by pool: the diffs are not taken on every pass. */
const worktreesAskedAt = new WeakMap<object, number>();

/** The remote-tracking refs a worktree's diff is taken from, in order: the default branch as the clone knows it, then the two names a default branch has. */
const DIFF_BASES = DEFAULT_BRANCH_REFS;

/**
 * The runs whose worktree the board is to read now (A11-452): a run at work (not planning, not a talk) in a repository this machine has, with no pull request yet, while a run is queued in that repository, since only a queued run
 * is held by what the worker holds. Asked for at most once in {@link READ_RETRY_MS}, and the time is taken here, as the read is begun. A run keeps being read while it is at work, so the files it commits later are held too.
 * @param ctx the pool's context, with its store and clock
 */
export function takeWorktreesToRead(ctx: PoolContext): Entry[] {
  const { entries } = ctx.store.get();
  const asked = worktreesAskedAt.get(ctx.store);
  if (asked !== undefined && ctx.now() - asked < READ_RETRY_MS) return [];
  const queuedIn = new Set(entries.filter((entry) => entry.phase === "queued").map((entry) => repoOf(entry)));
  const runs = entries.filter((entry) => isWorktreeToRead(ctx, entry) && queuedIn.has(repoOf(entry)));
  if (runs.length > 0) worktreesAskedAt.set(ctx.store, ctx.now());
  return runs;
}

/**
 * Whether the worktree of `entry` is to be read: it is at work and plans nothing, has no pull request, and its repository is cloned here and its worktree is on disk (a run with none has nothing to read, and no read is begun for it).
 * @param ctx the pool's context, with its settings and run places
 * @param entry the run asked about
 */
function isWorktreeToRead(ctx: PoolContext, entry: Entry): boolean {
  const repo = repoOf(entry);
  const atWork = (entry.phase === "starting" || entry.phase === "running") && !isPlanning(ctx, entry) && entry.talk !== true;
  return atWork && repo !== null && ctx.settings.clones[repo] !== undefined && pullsOf(entry).length === 0 && worktreesIn(runPlace(ctx, entry).folder).includes(repo);
}

/**
 * Record the files each of `runs` has committed in its worktree (A11-452): `git diff --name-only <default>...HEAD` in the worktree of its repository, all at once and each given `ctx.readMs`. A run whose worktree is not there or cannot be read
 * clears what it held, and holds its repository as before; one with no commit records an empty list, which holds its repository too unless the run waits on a person (A11-533). A failed or late read is logged once for the run. Never throws. An earlier list is cleared rather than kept, so the hold is the repository's and never a list that may be out of date.
 * @param ctx the pool's context, with its git, clock and read limit
 * @param runs the runs whose worktrees are read
 */
export async function readCommittedFiles(ctx: PoolContext, runs: readonly Entry[]): Promise<void> {
  const found = await Promise.all(runs.map((run) => readCommittedFilesOf(ctx, run)));
  const read = new Map(found.filter((each) => each !== null));
  if (read.size > 0) update(ctx, (queue) => recordCommittedFiles(queue, read));
}

async function readCommittedFilesOf(ctx: PoolContext, run: Entry): Promise<readonly [string, string[] | null]> {
  const repo = repoOf(run) ?? "";
  try {
    return [run.ticket.key, await readWorktreeFiles(ctx, run, repo)] as const;
  } catch (err) {
    noteWorktreeReadFailure(ctx, run, err);
    return [run.ticket.key, null] as const;
  }
}

async function readWorktreeFiles(ctx: PoolContext, run: Entry, repo: string): Promise<string[] | null> {
  const { folder } = runPlace(ctx, run);
  if (!worktreesIn(folder).includes(repo)) return null;
  const worktree = join(folder, repo);
  return withinTime(ctx.readMs, `the diff of ${run.ticket.key}'s worktree`, committedFilesOf(ctx.git, worktree, repo));
}

function noteWorktreeReadFailure(ctx: PoolContext, run: Entry, err: unknown): void {
  if (!ctx.recordSaid.has(`worktree:${run.ticket.key}`)) log(`${run.ticket.key}: its worktree's commits could not be read, so it holds its whole repository: ${messageOf(err)}`);
  ctx.recordSaid.add(`worktree:${run.ticket.key}`);
}

/**
 * The files `HEAD` of `worktree` in `repo` has beyond the default branch (`git diff --name-only <base>...HEAD`), from the first of {@link DIFF_BASES} the worktree has, then the files changed and not committed (`git status`), so a run that
 * waits on a person with edits it has not committed still holds them (A11-533); each as `<repo>:<path>`, read by `git`. Throws when no base is there or git fails.
 * @param git the git runner
 * @param worktree the folder of the worktree
 * @param repo the clone name of the repository
 */
async function committedFilesOf(git: Git, worktree: string, repo: string): Promise<string[]> {
  for (const base of DIFF_BASES) {
    const has = await git(worktree, ["rev-parse", "--verify", "--quiet", base]).then(() => true, () => false);
    if (has) return (await changedFilesOf(git, worktree, base)).map((file) => `${repo}:${file}`);
  }
  throw new Error(`the worktree has none of ${DIFF_BASES.join(", ")} to diff from`);
}

/**
 * The files `git` finds `worktree` has changed beyond `base`: committed (`git diff --name-only <base>...HEAD`), then changed and not committed, or new (`git status`), each once.
 * @param git the git runner
 * @param worktree the folder of the worktree
 * @param base the remote-tracking ref the diff is taken from
 */
async function changedFilesOf(git: Git, worktree: string, base: string): Promise<string[]> {
  const committed = (await git(worktree, ["diff", "--name-only", `${base}...HEAD`])).split("\n");
  const uncommitted = uncommittedOf(await git(worktree, ["status", "--porcelain=v1", "-uall"]));
  return [...new Set([...committed, ...uncommitted])].filter((file) => file !== "");
}

/**
 * The paths `git status --porcelain=v1` names in `status`: each line's path after its two status letters, and a rename's new path. PURE.
 * @param status the output of `git status --porcelain=v1`
 */
const uncommittedOf = (status: string): string[] =>
  status.split("\n").filter((line) => line.length > 3).map((line) => line.slice(3).split(" -> ").at(-1) ?? "");
