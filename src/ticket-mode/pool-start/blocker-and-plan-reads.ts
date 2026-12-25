/**
 * The reads a start is decided on, each recorded on the queue as it ends: the blockers of the queued runs, the commit their blockers' branches are at, the repository of each project, and the paths their plans declare. The pass waits on none of them (`pool-start-reads.ts`).
 */
import { type Entry, SETTLED } from "../queue/queue-entries-and-outcomes.ts";
import { recordPlannedAgainst } from "../queue/queue-ticket-text.ts";
import { plannedAgainstIn, planFiles } from "../pool-ticket-text/pool-ticket-text.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { withinTime } from "../../install/time-limit.ts";
import { type Blocker, type Ticket, type TicketSource } from "../ticket-source/source.ts";
import { repositoryOfProject } from "../ticket-picking/project-repo.ts";
import { remoteHead } from "../stacked-pulls/stack-rebase.ts";
import { repositoryOf } from "../board-view/pull-status-and-notes.ts";
import { type TicketSettings } from "../settings/settings.ts";
import { READ_RETRY_MS, retryTime } from "../queue/start-reads.ts";
import { recordBlockers, recordHeads, recordPaths, recordPathsFailure, recordProjectRepos } from "../queue/queue-transitions.ts";
import { basename } from "node:path";
import { existsSync, readFileSync, statSync } from "node:fs";
import { parsePaths } from "../plan-claims/overlap.ts";
import { stepPathsOf } from "../plan-claims/plan-step-sections.ts";
import { PLAN_FILE_BYTES } from "../pool-settle/pool-outcome.ts";

type ProjectSummaries = NonNullable<TicketSource["projectSummaries"]>;
type BlockersAsk = NonNullable<TicketSource["blockers"]>;
type BranchedBlocker = Blocker & Readonly<{ branch: string }>;
type HeadRead = Promise<readonly [string, string | null]>;
type HeadReads = Readonly<{ entry: Entry; reads: HeadRead[] }>;
type PlanPaths = { paths: string[]; stepPaths: Record<string, string[]> };

/**
 * Ask the tracker which tickets block each of `keys`, and which project each is in, and record both on each queued run: the project's repository is the
 * run's default (`project-repo.ts`), so it is read here too, from the summary the tracker holds now. Then the commit each stacked blocker's branch is at
 * is read (`readHeads`). A source that cannot say records none, so nothing waits; a key the tracker has no ticket for is recorded with none, so it starts
 * and fails on its own. Each is stamped with when it was read (`blockersReadAt`, A11-364).
 *
 * NEVER WAITS PAST `ctx.readMs`, AND NEVER THROWS FOR A FAILED OR LATE ANSWER (A11-359, A11-364). A run whose blockers have never been read is asked for on its own when the batch fails, so one ticket the tracker cannot read, or
 * cannot read in time, is the one that fails and the runs beside it are read. The runs whose blockers were read before are asked in one batch, and a batch that fails changes nothing: their last good read stands. Returns why each
 * key that could not be read could not, by key: the caller records it with when the board asks again (`pool-start-reads.ts`). The project read starts first so it runs beside the blocker reads: it holds no start, and a failure of it keeps the repository each run last had.
 * Awaited only when the source can say, since an extra turn here would delay a start that waits on nothing (see `headsToRead`). Without the tracker's summaries, a run that already has a repository keeps it, and only a run with none is decided from the summary its ticket was queued with.
 * @param ctx the pool, with its source and its read limit
 * @param keys the keys of the queued runs to read
 */
export async function readBlockers(ctx: PoolContext, keys: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const { source, store } = ctx;
  if (keys.length === 0) return new Map();
  const projects = summariesOf(ctx, keys);
  const unread = unreadOf(store.get().entries, keys);
  const answers = source.blockers === undefined ? [{ keys, found: new Map<string, readonly Blocker[]>() }] : await answersOf(ctx, keys, unread);
  const { found, failed } = settled(answers);
  const summaries = projects === undefined ? undefined : await projects;
  recordProjectRepositories(ctx, keys, summaries);
  update(ctx, (queue) => recordBlockers(queue, found, ctx.now()));
  return failed;
}

/** What one ask of the tracker for the blockers of `keys` came back with: the blockers it found, or the reason it failed. */
type BlockerAnswer = Readonly<{ keys: readonly string[]; found: ReadonlyMap<string, readonly Blocker[]> }> | Readonly<{ keys: readonly string[]; failure: string }>;

function unreadOf(entries: readonly Entry[], keys: readonly string[]): string[] {
  return keys.filter((key) => entries.find((entry) => entry.ticket.key === key)?.blockers === undefined);
}

function answersOf(ctx: PoolContext, keys: readonly string[], unread: readonly string[]): Promise<BlockerAnswer[]> {
  return Promise.all([askEach(ctx, unread), askBlockers(ctx, keys.filter((key) => !unread.includes(key)))]).then((groups) => groups.flat());
}

/**
 * The blockers each answer found, by key (a key the tracker has no ticket for has none), and the reason each key of a failed answer could not be read. PURE.
 * @param answers what each ask of the tracker came back with: the blockers it found, or why it failed
 */
function settled(answers: readonly BlockerAnswer[]): { found: Map<string, readonly Blocker[]>; failed: Map<string, string> } {
  const found = new Map<string, readonly Blocker[]>();
  const failed = new Map<string, string>();
  for (const answer of answers) {
    if ("failure" in answer) answer.keys.forEach((key) => failed.set(key, answer.failure));
    else answer.keys.forEach((key) => found.set(key, answer.found.get(key) ?? []));
  }
  return { found, failed };
}

/**
 * `keys`' blockers asked of the tracker in one call that is given `ctx.readMs`. No key is no call. A source that cannot say finds none. Never throws.
 * @param ctx the pool, with its source and its read limit
 * @param keys the keys whose blockers are asked
 */
function askBlockers(ctx: PoolContext, keys: readonly string[]): Promise<BlockerAnswer[]> {
  const { source } = ctx;
  if (keys.length === 0) return Promise.resolve([]);
  if (source.blockers === undefined) return Promise.resolve([{ keys, found: new Map() }]);
  return askTracker(ctx, keys, source.blockers.bind(source));
}

async function askTracker(ctx: PoolContext, keys: readonly string[], ask: BlockersAsk): Promise<BlockerAnswer[]> {
  try {
    return [{ keys, found: await withinTime(ctx.readMs, `the tracker's read of the blockers of ${keys.join(", ")}`, ask(keys)) }];
  } catch (err) {
    return [{ keys, failure: messageOf(err) }];
  }
}

/**
 * The blockers of the runs that have none read, in one call. A call that fails, or does not finish in time, is asked again one run at a time, at once, each given `ctx.readMs`: a ticket the tracker cannot read, or cannot read in time, is
 * the one that fails, and the runs beside it are read (A11-359). A single run's failure is its own.
 * @param ctx the pool, with its source and its read limit
 * @param keys the keys whose blockers were not read in the batch
 */
async function askEach(ctx: PoolContext, keys: readonly string[]): Promise<BlockerAnswer[]> {
  const together = await askBlockers(ctx, keys);
  if (keys.length < 2 || together.every((answer) => !("failure" in answer))) return together;
  return (await Promise.all(keys.map((key) => askBlockers(ctx, [key])))).flat();
}

/**
 * The project summaries the tracker gives for `keys`, or undefined when it cannot say within `ctx.readMs`: the repositories then come from the ones the runs have, or the summaries the tickets were queued with, and the
 * failure is logged. A failed summary read never stops a start, as it is not a blocker, so a run is not held back by it (A11-116).
 * @param ctx the pool, with its source and its read limit
 * @param keys the keys whose projects are read
 */
function summariesOf(ctx: PoolContext, keys: readonly string[]): Promise<ReadonlyMap<string, string | null> | undefined> | undefined {
  const { source } = ctx;
  return source.projectSummaries === undefined ? undefined : readSummaries(ctx, keys, source.projectSummaries.bind(source));
}

async function readSummaries(ctx: PoolContext, keys: readonly string[], ask: ProjectSummaries): Promise<ReadonlyMap<string, string | null> | undefined> {
  try {
    return await withinTime(ctx.readMs, "the tracker's read of the projects", ask(keys));
  } catch (err) {
    log(`the tracker could not say which projects the queued tickets are in: ${messageOf(err)}`);
    return undefined;
  }
}

function recordProjectRepositories(ctx: PoolContext, keys: readonly string[], summaries: ReadonlyMap<string, string | null> | undefined): void {
  const { settings, source, store } = ctx;
  const clones = Object.keys(settings.clones);
  const repoKeys = summaries !== undefined || source.projectSummaries === undefined ? keys : keys.filter((key) => store.get().entries.find((e) => e.ticket.key === key)?.projectRepo === undefined);
  update(ctx, (queue) => recordProjectRepos(queue, projectRepos({ entries: store.get().entries, keys: repoKeys, summaries, clones })));
}

/**
 * Whether a blocker's branch is to be read: it has one, and the blocker is not done, canceled or a duplicate (`readHeads`). PURE.
 * @param blocker the blocker to check
 */
const branchToRead = (blocker: Blocker): blocker is BranchedBlocker => blocker.branch !== undefined && !SETTLED.has(blocker.state);

/**
 * The summary a run's project names: the tracker's now, or, where the source cannot say, the one the ticket was queued with. A project the tracker gives none has none. PURE.
 * @param summaries the summaries the tracker gave by key, or undefined when it could not say
 * @param entry the queued run, when it is known
 * @param key the ticket key of the run
 */
const summaryOf = (summaries: ReadonlyMap<string, string | null> | undefined, entry: Entry | undefined, key: string): string | null | undefined =>
  summaries === undefined ? entry?.ticket.projectSummary : summaries.get(key) ?? null;

/**
 * Whether a queued run among `keys` has a blocker whose branch is to be read (`readHeads`). PURE.
 * @param entry the queued run to check
 * @param keys the keys being read
 */
const isReadable = (entry: Entry, keys: readonly string[]): boolean => entry.phase === "queued" && keys.includes(entry.ticket.key) && (entry.blockers ?? []).some(branchToRead);

/**
 * The repository each of `keys`' projects names, among `clones`, by key (`project-repo.ts`), read from the summaries the tracker gave or each ticket's own. PURE.
 * @param given what the repositories are read from
 * @param given.entries the entries of the queue
 * @param given.keys the keys whose repository is read
 * @param given.summaries the tracker's summaries by key, or undefined when it could not say
 * @param given.clones the repositories this machine has a clone of
 */
function projectRepos({ entries, keys, summaries, clones }: Readonly<{ entries: readonly Entry[]; keys: readonly string[]; summaries: ReadonlyMap<string, string | null> | undefined; clones: readonly string[] }>): Map<string, string | null> {
  return new Map(keys.map((key) => [key, repositoryOfProject(summaryOf(summaries, entries.find((e) => e.ticket.key === key), key), clones)]));
}

/**
 * Whether any run `isReadable` names has a clone to read in, so the heads are read this pass.
 * @param ctx the pool, with its settings and its store
 * @param keys the keys being read
 */
export function headsToRead(ctx: PoolContext, keys: readonly string[]): boolean {
  const { settings, store } = ctx;
  return store.get().entries.some((entry) => isReadable(entry, keys) && cloneOfRun(settings, entry) !== undefined);
}

/**
 * The clone a run's blockers' branches are read in: the one of its planned or project's repository, when this machine has it (`readHeads`).
 * @param settings the ticket settings, with the clone of each repository
 * @param entry the queued run whose blockers are read
 */
function cloneOfRun(settings: TicketSettings, entry: Entry): string | undefined {
  const repo = repositoryOf(entry);
  const clone = repo === null ? undefined : settings.clones[repo];
  return clone !== undefined && existsSync(clone) ? clone : undefined;
}

/**
 * Record the commit each stacked blocker's branch is at on the remote of the repository its blocked run works in, as `head` (A11-116): a branch that is not
 * pushed there has none, and is not stackable. Only the blockers a run could stack on are asked: those with a branch that are not completed, canceled or a
 * duplicate. The branches are asked at once, each given `ctx.readMs` (A11-359), so a remote that never answers costs the pass one wait and not one for each. A failed or late `ls-remote` keeps the head the blocker last had
 * and is logged once per pass, so the pass is never thrown out of. A repository this machine does not have is no place a branch can be read from, so its blockers carry no head and none of them stacks.
 * @param ctx the pool, with its git, settings, store and read limit
 * @param keys the keys whose blockers' heads are read
 */
export async function readHeads(ctx: PoolContext, keys: readonly string[]): Promise<void> {
  const { store } = ctx;
  const noteFailure = headFailureNote();
  const reads = store.get().entries.flatMap((entry) => headReadsOf({ ctx, entry, keys, noteFailure }));
  const heads = new Map<string, Map<string, string>>();
  for (const { entry, reads: read } of reads) heads.set(entry.ticket.key, await foundHeads(read));
  update(ctx, (queue) => recordHeads(queue, heads));
}

type HeadFailure = Readonly<{ entry: Entry; blocker: BranchedBlocker; err: unknown }>;

function headFailureNote(): (failure: HeadFailure) => void {
  let logged = false;
  return ({ entry, blocker, err }) => {
    if (!logged) log(`${entry.ticket.key}: the remote could not say where ${blocker.branch} is: ${messageOf(err)}`);
    logged = true;
  };
}

function headReadsOf({ ctx, entry, keys, noteFailure }: Readonly<{ ctx: PoolContext; entry: Entry; keys: readonly string[]; noteFailure: (failure: HeadFailure) => void }>): HeadReads[] {
  const clone = cloneOfRun(ctx.settings, entry);
  if (!isReadable(entry, keys) || clone === undefined) return [];
  return [{ entry, reads: (entry.blockers ?? []).filter(branchToRead).map((blocker) => readHead({ ctx, entry, clone, blocker, noteFailure })) }];
}

async function readHead({ ctx, entry, clone, blocker, noteFailure }: Readonly<{ ctx: PoolContext; entry: Entry; clone: string; blocker: BranchedBlocker; noteFailure: (failure: HeadFailure) => void }>): Promise<readonly [string, string | null]> {
  try {
    return [blocker.key, await withinTime(ctx.readMs, `the remote's read of ${blocker.branch}`, remoteHead(ctx.git, clone, blocker.branch))] as const;
  } catch (err) {
    noteFailure({ entry, blocker, err });
    return [blocker.key, blocker.head ?? null] as const;
  }
}

async function foundHeads(reads: readonly HeadRead[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const settled = await Promise.all(reads);
  settled.forEach(([blocker, head]) => {
    if (head !== null) found.set(blocker, head);
  });
  return found;
}

/**
 * Read the paths each of `entries`' plans declares, and record them on the runs, all at once and each as its own read ends, so a plan that is slow to download holds no other. A plan the tracker refuses to give, or does not give
 * within `ctx.readMs` (A11-359, A11-364), or one the board cannot parse, is recorded as that run's failure, with when it is asked again, and said in the log; each other plan is read as it would be: one ticket's plan does not hold the
 * others, since a run whose plan is unread is never started, so a failing one is not started beside a run it may overlap (A11-125). A download that outlives its timeout is not cancelled, and its late files are read by the next try.
 * A machine that names no plan downloads nothing, so its paths are recorded in the pass that asks.
 * @param ctx the pool, with its settings, its clock and its read limit
 * @param entries the queued runs whose plans are read
 */
export async function readPaths(ctx: PoolContext, entries: readonly Entry[]): Promise<void> {
  const reading = entries.map(({ ticket }) => readPathsOf(ctx, ticket));
  if (ctx.settings.plan !== null) await Promise.all(reading);
}

/**
 * Read one ticket's plan and record its paths and stamp, or why it could not be read. Never throws. The plan's stamp is read from the same download: it says which text of the ticket the plan was written against.
 * @param ctx the pool, with its settings, its clock and its read limit
 * @param ticket the ticket whose plan is read
 */
async function readPathsOf(ctx: PoolContext, ticket: Ticket): Promise<void> {
  const retryAt = ctx.now() + READ_RETRY_MS;
  const why = await readPlanPaths(ctx, ticket);
  if (why === null) return;
  update(ctx, (queue) => recordPathsFailure(queue, new Map([[ticket.key, why]]), retryAt));
  log(`${ticket.key}: its plan could not be read (${why}); the board asks again at ${retryTime(retryAt)}`);
}

async function readPlanPaths(ctx: PoolContext, ticket: Ticket): Promise<string | null> {
  try {
    await downloadAndRecordPlan(ctx, ticket);
    return null;
  } catch (err) {
    return messageOf(err).split("\n")[0];
  }
}

async function downloadAndRecordPlan(ctx: PoolContext, ticket: Ticket): Promise<void> {
  const files = ctx.settings.plan === null ? [] : await withinTime(ctx.readMs, `the download of ${ticket.key}'s plan`, planFiles(ctx, ticket));
  const declared = pathsIn(files, ctx.settings.plan);
  const stamp = plannedAgainstIn(files, ctx.settings.plan);
  update(ctx, (queue) => recordPlannedAgainst(recordPaths(queue, new Map([[ticket.key, declared.paths]]), new Map([[ticket.key, declared.stepPaths]])), new Map([[ticket.key, stamp]])));
}

/**
 * What a ticket's plan files declare of the files its work touches: the repository-prefixed paths of their `## Paths` sections, each once, and the paths each step section lists, by step number
 * (A11-175, see `plan-step-sections.ts`). A file that is not a plan, or is too large, declares none. The first plan file to list a step's paths gives them.
 * @param files the files downloaded for the ticket's plan
 * @param plan the pattern naming the plan files, or null when the machine names none
 */
function pathsIn(files: readonly string[], plan: string | null): PlanPaths {
  let found: PlanPaths = { paths: [], stepPaths: {} };
  if (plan === null) return found;
  const pattern = new RegExp(plan);
  for (const file of files) {
    if (!pattern.test(basename(file)) || statSync(file).size > PLAN_FILE_BYTES) continue;
    found = withPlanPaths(found, readFileSync(file, "utf8"));
  }
  return found;
}

function withPlanPaths(found: PlanPaths, text: string): PlanPaths {
  const paths = [...found.paths];
  parsePaths(text).forEach((path) => {
    if (!paths.includes(path)) paths.push(path);
  });
  const stepPaths = { ...found.stepPaths };
  for (const [step, stepped] of Object.entries(stepPathsOf(text))) stepPaths[step] ??= stepped;
  return { paths, stepPaths };
}
