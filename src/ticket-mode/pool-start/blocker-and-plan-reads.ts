/**
 * The reads a start is decided on, each recorded on the queue as it ends: the blockers of the queued runs, the commit their blockers' branches are at, the repository of each project, and the paths their plans declare. The pass waits on none of them (`pool-start-reads.ts`).
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename } from "node:path";

import { withinTime } from "../../install/time-limit.ts";
import type { Blocker, Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { repositoryOf } from "../board-view/waits-on.ts";
import { parsePaths } from "../plan-claims/overlap.ts";
import { stepPathsOf } from "../plan-claims/plan-step-sections.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { PLAN_FILE_BYTES } from "../pool-settle/pool-outcome.ts";
import { planFiles, plannedAgainstIn } from "../pool-ticket-text/pool-ticket-text.ts";
import { isProjectRepositoryRead } from "../queue/project-repository-read.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { SETTLED } from "../queue/queue-entries-and-outcomes.ts";
import { recordPlannedAgainst } from "../queue/queue-ticket-text.ts";
import { recordBlockers, recordHeads, recordPaths, recordPathsFailure, recordProjectRepos } from "../queue/queue-transitions.ts";
import { READ_RETRY_MS, retryTime } from "../queue/start-reads.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import { remoteHead } from "../stacked-pulls/stack-rebase.ts";
import { repositoryOfProject } from "../ticket-picking/project-repository.ts";
import type { BlockerAnswer, BlockersAsk, BlockerSettlement, BranchedBlocker, HeadNote, HeadRead, HeadReadArguments, HeadReads, HeadReadsArguments, PlanPaths, ProjectRepositoryArguments, ProjectSummaries } from "./blocker-and-plan-reads.types.ts";


/**
 * Ask the tracker which tickets block each of `keys`, and which project each is in, and record both on each queued run: the project's repository is the
 * run's default (`project-repository.ts`), so it is read here too, from the summary the tracker holds now. Then the commit each stacked blocker's branch is at
 * is read (`readHeads`). A source that cannot say records none, so nothing waits; a key the tracker has no ticket for is recorded with none, so it starts
 * and fails on its own. Each is stamped with when it was read (`blockersReadAt`, A11-364).
 *
 * NEVER WAITS PAST `context.readMs`, AND NEVER THROWS FOR A FAILED OR LATE ANSWER (A11-359, A11-364). A run whose blockers have never been read is asked for on its own when the batch fails, so one ticket the tracker cannot read, or
 * cannot read in time, is the one that fails and the runs beside it are read. The runs whose blockers were read before are asked in one batch, and a batch that fails changes nothing: their last good read stands. Returns why each
 * key that could not be read could not, by key: the caller records it with when the board asks again (`pool-start-reads.ts`). The project read starts first so it runs beside the blocker reads: it holds no start, and a failure of it keeps the repository each run last had.
 * Awaited only when the source can say, since an extra turn here would delay a start that waits on nothing (see `isHeadsToRead`). Without the tracker's summaries, a run that already has a repository keeps it, and only a run with none is decided from the summary its ticket was queued with.
 * @param context the pool, with its source and its read limit
 * @param keys the keys of the queued runs to read
 */
export async function readBlockers(context: PoolContext, keys: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const { source, store } = context;
  if (keys.length === 0) return new Map();
  const projects = summariesOf(context, keys);
  const unread = unreadOf(store.get().entries, keys);
  const answers = source.blockers === undefined ? [{ keys, found: new Map<string, readonly Blocker[]>() }] : await answersOf(context, keys, unread);
  const { found, failed } = settled(answers);
  const summaries = projects === undefined ? undefined : await projects;
  recordProjectRepositories(context, keys, summaries);
  update(context, (queue) => recordBlockers(queue, found, context.now()));
  return failed;
}

/**
 * What one ask of the tracker for the blockers of `keys` came back with: the blockers it found, or the reason it failed.
 * @param entries the runs whose blockers are read
 * @param keys the ticket keys asked about
 */
function unreadOf(entries: readonly Entry[], keys: readonly string[]): string[] {
  return keys.filter((key) => entries.find((entry) => entry.ticket.key === key)?.blockers === undefined);
}

async function answersOf(context: PoolContext, keys: readonly string[], unread: readonly string[]): Promise<BlockerAnswer[]> {
  const groups = await Promise.all([askEach(context, unread), askBlockers(context, keys.filter((key) => !unread.includes(key)))]);
  return groups.flat();
}

function settled(answers: readonly BlockerAnswer[]): BlockerSettlement {
  const found = new Map<string, readonly Blocker[]>();
  const failed = new Map<string, string>();
  for (const answer of answers) settleAnswer(answer, found, failed);
  return { found, failed };
}

/**
 * The blockers each answer found, by key (a key the tracker has no ticket for has none), and the reason each key of a failed answer could not be read. PURE.
 * @param answer what one ask of the tracker came back with: the blockers it found, or why it failed
 * @param found the blockers found so far, by key
 * @param failed the reason each failed key failed, so far
 */
function settleAnswer(answer: BlockerAnswer, found: Map<string, readonly Blocker[]>, failed: Map<string, string>): void {
  if ("failure" in answer) {
    for (const key of answer.keys) failed.set(key, answer.failure);
  } else {
    for (const key of answer.keys) found.set(key, answer.found.get(key) ?? []);
  }
}

/**
 * `keys`' blockers asked of the tracker in one call that is given `context.readMs`. No key is no call. A source that cannot say finds none. Never throws.
 * @param context the pool, with its source and its read limit
 * @param keys the keys whose blockers are asked
 */
function askBlockers(context: PoolContext, keys: readonly string[]): Promise<BlockerAnswer[]> {
  const { source } = context;
  if (keys.length === 0) return Promise.resolve([]);
  if (source.blockers === undefined) return Promise.resolve([{ keys, found: new Map() }]);
  return askTracker(context, keys, source.blockers.bind(source));
}

async function askTracker(context: PoolContext, keys: readonly string[], ask: BlockersAsk): Promise<BlockerAnswer[]> {
  try {
    return [{ keys, found: await withinTime(context.readMs, `the tracker's read of the blockers of ${keys.join(", ")}`, ask(keys)) }];
  } catch (error) {
    return [{ keys, failure: messageOf(error) }];
  }
}

/**
 * The blockers of the runs that have none read, in one call. A call that fails, or does not finish in time, is asked again one run at a time, at once, each given `context.readMs`: a ticket the tracker cannot read, or cannot read in time, is
 * the one that fails, and the runs beside it are read (A11-359). A single run's failure is its own.
 * @param context the pool, with its source and its read limit
 * @param keys the keys whose blockers were not read in the batch
 */
async function askEach(context: PoolContext, keys: readonly string[]): Promise<BlockerAnswer[]> {
  const together = await askBlockers(context, keys);
  if (keys.length < 2 || together.every((answer) => !("failure" in answer))) return together;
  const groups = await Promise.all(keys.map((key) => askBlockers(context, [key])));
  return groups.flat();
}

/**
 * The project summaries the tracker gives for `keys`, or undefined when it cannot say within `context.readMs`: the repositories then come from the ones the runs have, or the summaries the tickets were queued with, and the
 * failure is logged. A failed summary read never stops a start, as it is not a blocker, so a run is not held back by it (A11-116).
 * @param context the pool, with its source and its read limit
 * @param keys the keys whose projects are read
 */
function summariesOf(context: PoolContext, keys: readonly string[]): Promise<ReadonlyMap<string, string | null> | undefined> | undefined {
  const { source } = context;
  return source.projectSummaries === undefined ? undefined : readSummaries(context, keys, source.projectSummaries.bind(source));
}

async function readSummaries(context: PoolContext, keys: readonly string[], ask: ProjectSummaries): Promise<ReadonlyMap<string, string | null> | undefined> {
  try {
    return await withinTime(context.readMs, "the tracker's read of the projects", ask(keys));
  } catch (error) {
    log(`the tracker could not say which projects the queued tickets are in: ${messageOf(error)}`);
    return undefined;
  }
}

function recordProjectRepositories(context: PoolContext, keys: readonly string[], summaries: ReadonlyMap<string, string | null> | undefined): void {
  const { settings, source, store } = context;
  const clones = Object.keys(settings.clones);
  const repositoryKeys = summaries !== undefined || source.projectSummaries === undefined ? keys : keys.filter((key) => !isProjectRepositoryRead(store.get().entries.find((each) => each.ticket.key === key)));
  update(context, (queue) => recordProjectRepos(queue, projectRepos({ entries: store.get().entries, keys: repositoryKeys, summaries, clones })));
}

/**
 * Whether a blocker's branch is to be read: it has one, and the blocker is not done, canceled or a duplicate (`readHeads`). PURE.
 * @param blocker the blocker to check
 */
const isBranchToRead = (blocker: Blocker): blocker is BranchedBlocker => blocker.branch !== undefined && !SETTLED.has(blocker.state);

/**
 * The summary a run's project names: the tracker's now, or, where the source cannot say, the one the ticket was queued with. A project the tracker gives none has none. PURE.
 * @param summaries the summaries the tracker gave by key, or undefined when it could not say
 * @param entry the queued run, when it is known
 * @param key the ticket key of the run
 */
const summaryOf = (summaries: ReadonlyMap<string, string | null> | undefined, entry: Entry | undefined, key: string): string | null =>
  summaries === undefined ? entry?.ticket.projectSummary ?? null : summaries.get(key) ?? null;

/**
 * Whether a queued run among `keys` has a blocker whose branch is to be read (`readHeads`). PURE.
 * @param entry the queued run to check
 * @param keys the keys being read
 */
const isReadable = (entry: Entry, keys: readonly string[]): boolean => entry.phase === "queued" && keys.includes(entry.ticket.key) && (entry.blockers ?? []).some(isBranchToRead);

/**
 * The repository each of `keys`' projects names, among `clones`, by key (`project-repository.ts`), read from the summaries the tracker gave or each ticket's own. PURE.
 * @param given what the repositories are read from
 * @param given.entries the entries of the queue
 * @param given.keys the keys whose repository is read
 * @param given.summaries the tracker's summaries by key, or undefined when it could not say
 * @param given.clones the repositories this machine has a clone of
 */
function projectRepos({ entries, keys, summaries, clones }: ProjectRepositoryArguments): Map<string, string | null> {
  return new Map(keys.map((key) => [key, repositoryOfProject(summaryOf(summaries, entries.find((each) => each.ticket.key === key), key) ?? undefined, clones)]));
}

/**
 * Whether any run `isReadable` names has a clone to read in, so the heads are read this pass.
 * @param context the pool, with its settings and its store
 * @param keys the keys being read
 */
export function isHeadsToRead(context: PoolContext, keys: readonly string[]): boolean {
  const { settings, store } = context;
  return store.get().entries.some((entry) => isReadable(entry, keys) && cloneOfRun(settings, entry) !== undefined);
}

/**
 * The clone a run's blockers' branches are read in: the one of its planned or project's repository, when this machine has it (`readHeads`).
 * @param settings the ticket settings, with the clone of each repository
 * @param entry the queued run whose blockers are read
 */
function cloneOfRun(settings: TicketSettings, entry: Entry): string | undefined {
  const repository = repositoryOf(entry);
  const clone = repository === null ? undefined : settings.clones[repository];
  return clone !== undefined && existsSync(clone) ? clone : undefined;
}

/**
 * Record the commit each stacked blocker's branch is at on the remote of the repository its blocked run works in, as `head` (A11-116): a branch that is not
 * pushed there has none, and is not stackable. Only the blockers a run could stack on are asked: those with a branch that are not completed, canceled or a
 * duplicate. The branches are asked at once, each given `context.readMs` (A11-359), so a remote that never answers costs the pass one wait and not one for each. A failed or late `ls-remote` keeps the head the blocker last had
 * and is logged once per pass, so the pass is never thrown out of. A repository this machine does not have is no place a branch can be read from, so its blockers carry no head and none of them stacks.
 * @param context the pool, with its git, settings, store and read limit
 * @param keys the keys whose blockers' heads are read
 */
export async function readHeads(context: PoolContext, keys: readonly string[]): Promise<void> {
  const { store } = context;
  const noteFailure = headFailureNote();
  const reads = store.get().entries.flatMap((entry) => headReadsOf({ context, entry, keys, noteFailure }));
  const heads = new Map<string, Map<string, string>>();
  for (const { entry, reads: read } of reads) heads.set(entry.ticket.key, await foundHeads(read));
  update(context, (queue) => recordHeads(queue, heads));
}


function headFailureNote(): HeadNote {
  let isLogged = false;
  return ({ entry, blocker, error }) => {
    if (!isLogged) log(`${entry.ticket.key}: the remote could not say where ${blocker.branch} is: ${messageOf(error)}`);
    isLogged = true;
  };
}

function headReadsOf({ context, entry, keys, noteFailure }: HeadReadsArguments): HeadReads[] {
  const clone = cloneOfRun(context.settings, entry);
  if (clone === undefined || !isReadable(entry, keys)) return [];
  return [{ entry, reads: (entry.blockers ?? []).filter(isBranchToRead).map((blocker) => readHead({ context, entry, clone, blocker, noteFailure })) }];
}

async function readHead({ context, entry, clone, blocker, noteFailure }: HeadReadArguments): Promise<readonly [string, string | null]> {
  try {
    return [blocker.key, await withinTime(context.readMs, `the remote's read of ${blocker.branch}`, remoteHead(context.git, clone, blocker.branch))] as const;
  } catch (error) {
    noteFailure({ entry, blocker, error: error });
    return [blocker.key, blocker.head ?? null] as const;
  }
}

async function foundHeads(reads: readonly HeadRead[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const settled = await Promise.all(reads);
  for (const [blocker, head] of settled) {
    if (head !== null) found.set(blocker, head);
  }
  return found;
}

/**
 * Read the paths each of `entries`' plans declares, and record them on the runs, all at once and each as its own read ends, so a plan that is slow to download holds no other. A plan the tracker refuses to give, or does not give
 * within `context.readMs` (A11-359, A11-364), or one the board cannot parse, is recorded as that run's failure, with when it is asked again, and said in the log; each other plan is read as it would be: one ticket's plan does not hold the
 * others, since a run whose plan is unread is never started, so a failing one is not started beside a run it may overlap (A11-125). A download that outlives its timeout is not cancelled, and its late files are read by the next try.
 * A machine that names no plan downloads nothing, so its paths are recorded in the pass that asks.
 * @param context the pool, with its settings, its clock and its read limit
 * @param entries the queued runs whose plans are read
 */
export async function readPaths(context: PoolContext, entries: readonly Entry[]): Promise<void> {
  const reading = entries.map(({ ticket }) => readPathsOf(context, ticket));
  if (context.settings.plan !== null) await Promise.all(reading);
}

/**
 * Read one ticket's plan and record its paths and stamp, or why it could not be read. Never throws. The plan's stamp is read from the same download: it says which text of the ticket the plan was written against.
 * @param context the pool, with its settings, its clock and its read limit
 * @param ticket the ticket whose plan is read
 */
async function readPathsOf(context: PoolContext, ticket: Ticket): Promise<void> {
  const retryAt = context.now() + READ_RETRY_MS;
  const why = await readPlanPaths(context, ticket);
  if (why === null) return;
  update(context, (queue) => recordPathsFailure(queue, new Map([[ticket.key, why]]), retryAt));
  log(`${ticket.key}: its plan could not be read (${why}); the board asks again at ${retryTime(retryAt)}`);
}

async function readPlanPaths(context: PoolContext, ticket: Ticket): Promise<string | null> {
  try {
    await downloadAndRecordPlan(context, ticket);
    return null;
  } catch (error) {
    return messageOf(error).split("\n", 1)[0];
  }
}

async function downloadAndRecordPlan(context: PoolContext, ticket: Ticket): Promise<void> {
  const files = context.settings.plan === null ? [] : await withinTime(context.readMs, `the download of ${ticket.key}'s plan`, planFiles(context, ticket));
  const declared = pathsIn(files, context.settings.plan);
  const stamp = plannedAgainstIn(files, context.settings.plan);
  update(context, (queue) => recordPlannedAgainst(recordPaths(queue, new Map([[ticket.key, declared.paths]]), new Map([[ticket.key, declared.stepPaths]])), new Map([[ticket.key, stamp]])));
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
  for (const path of parsePaths(text)) {
    if (!paths.includes(path)) paths.push(path);
  }
  const stepPaths = { ...found.stepPaths };
  const stepEntries = Object.entries(stepPathsOf(text));
  for (const [step, stepped] of stepEntries) stepPaths[step] ??= stepped;
  return { paths, stepPaths };
}
