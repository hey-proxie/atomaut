// @ts-check
import { boardGuard } from "../missing-tickets/board.ts";
import { GONE, postOnTicket } from "../missing-tickets/post.ts";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { realExecAsync } from "../../plugins/active.ts";
import { attempt, attemptAsync } from "../../lib/attempt.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { toolPinOf } from "../pool-prepare/pool-pin.ts";
import { fileCapabilityRequests, fileFollowUps, queueCheckRuns } from "../pool-tracker/pool-check-runs.ts";
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { CodeHost, StackSettle } from "../../plugins/contracts/code-host.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { planTexts } from "../pool-ticket-text/pool-ticket-text.ts";
import { ciDaysPath, emptyLedger, loadLedger, type CiLedger } from "../ci-spend/ledger.ts";
import { DEPENDENCY_TICKETS_FILE } from "../dependency-updates/board.ts";
import { loadState } from "../dependency-updates/filed.ts";
import { reviewOnHead } from "../wait-on/wait-read.ts";
import { claimPost, closeComment, listedIds, markUnpostable, pruneChecks, releasePost, seedChecks, ticketsToSeed, unpostedChecks, type CheckRecord, type ChecksFile, type PlannedCheck } from "./checks.ts";
import { hostDoctorLines } from "./host-doctor.ts";
import { handOverdueToAgent, markOverdue, markShownToPerson } from "./dispatch.ts";
import { heldBySweep, isInstalled, mergesIn, type InstalledReads } from "./installed.ts";
import { closeObserved, filedKeys, observedChecks, watchedCiHistories, watchedReviewUrls, watchedSources, watchedStackMerges, watchesSweep, watchWindows, withFiledBaselines, type DoctorLine, type ObserveFacts, type Sighting } from "./observe.ts";
import { plannedChecksLeniently } from "./plan-section.ts";
import { stackSettlesSaid, type KeptSettles } from "./stack-settles-read.ts";
import { afterMergeChecksPath, changeChecks, loadChecks, loadLoopReadings, saveChecks } from "./store.ts";
import { adoptChecks } from "./adopted.ts";
import { errorLine } from "../failure-alerts/error-line.ts";

/**
 * One sweep, run at the end of each tracker refresh: every After-merge line a run listed that has no record yet becomes an open check, with what its ticket's plan says of it, so a check outlives its run's
 * dismissal; the closed checks no run lists any more are dropped after 30 days; each check the board watches is looked at (passed on the event it names, failed on the first breach of its window, passed when the window closes
 * clean, or handed to an agent when it cannot say); each Needs-you check is shown to the person; the checks that need a verifier run or the one-time migration are given to one; the follow-up of a failed check of the org's
 * is filed; and each close not posted yet is posted on its ticket. A file that cannot be read changes nothing, and is logged.
 *
 * @param ctx the pool's context: its runs, settings and clock
 */
export async function syncAfterMergeChecks(ctx: PoolContext): Promise<void> {
  const { settings } = ctx;
  const path = afterMergeChecksPath(settings.stateDir);
  const swept = await attemptAsync(() => sweepChecksFile(ctx, path));
  if (!swept.ok) log(`the After-merge checks in ${path} could not be swept: ${messageOf(swept.error)}`);
}

async function sweepChecksFile(ctx: PoolContext, path: string): Promise<void> {
  const { now } = ctx;
  const installed = await installedReader(ctx, seedListedChecks(ctx));
  await closeWhatTheBoardSaw(ctx, path, installed);
  changeChecks(path, (before) => markOverdue(markShownToPerson(before, now()), now()));
  queueCheckRuns(ctx, installed);
  fileFollowUps(ctx, followUpsSaid);
  fileCapabilityRequests(ctx, capabilitiesSaid);
  await postCloses(ctx, path, unpostedChecks(loadChecks(path)).map(({ id }) => id));
}

/**
 * Copy every After-merge line a run of `ctx` listed that has no check yet into one, with what its ticket's plan says of it, and drop the closed checks no run lists any more. Returns the file as it now is, and THROWS when it
 * cannot be read. The comment that lists a merged run's checks calls it first, so it can say who runs each.
 *
 * @param ctx the pool's context: its runs, settings and clock
 */
export function seedListedChecks(ctx: PoolContext): ChecksFile {
  const { settings, store, now } = ctx;
  const path = afterMergeChecksPath(settings.stateDir);
  const runs = store.get().entries;
  const planned = plansOf(ctx, ticketsToSeed(loadChecks(path), runs));
  return changeChecks(path, (before) => {
    const seeded = seedChecks(before, runs, { now: now(), planned });
    return pruneChecks(seeded, now(), listedIds(seeded, runs));
  });
}

/** The checks whose follow-up could not be filed, said once. */
const followUpsSaid = new Set<string>();
/** The capabilities whose ticket could not be filed, said once. */
const capabilitiesSaid = new Set<string>();

/**
 * Whether a check's change is in a release installed on this host, as one sweep reads it from the run log, the tool folder this instance runs from and the running version's history, for the open checks of `file`.
 *
 * @param ctx the pool's context, whose run log and tool folder are read
 * @param file the checks file, whose open checks the sweep asks about
 */
async function installedReader(ctx: PoolContext, file: ChecksFile): Promise<Installed> {
  const sources = { toolRoot: toolPinOf(ctx).toolRoot, merges: (key: string) => mergesIn(ctx.store.get().runLog?.[key]) };
  const open = Object.values(file.checks).filter(({ state }) => state === "open");
  const reads: InstalledReads = { ...sources, now: ctx.now, held: await heldBySweep(sources, open.map(({ key }) => key)) };
  return (check) => isInstalled(reads, check.key);
}

/**
 * Pass each check the board watches and saw happen, with its evidence, after recording the dependency sweep's filed tickets on each `sweep-ticket` check that began to watch in this sweep, so only a ticket filed
 * later passes it. Then each windowed check is looked at once: failed on the first breach, passed when its window closes clean, handed to an agent when the board cannot say; and an event the board waited a week for
 * and did not see hands its check to an agent.
 * An adopted check is made the board's before anything is read, so its source is read in this sweep.
 *
 * @param ctx the pool's context
 * @param path the checks file
 * @param installed says whether a check's change is installed on this host
 */
async function closeWhatTheBoardSaw(ctx: PoolContext, path: string, installed: Installed): Promise<void> {
  const file = changeChecks(path, (before) => adoptChecks(before, ctx.now()));
  const facts = await observeFacts(ctx, file, installed);
  const { dependencyTickets } = facts;
  const watched = dependencyTickets === null ? file : changeChecks(path, (before) => withFiledBaselines(before, filedKeys(dependencyTickets)));
  const passes = observedChecks(watched, facts);
  if (passes.length > 0) changeChecks(path, (before) => closeObserved(before, passes, ctx.now()));
  changeChecks(path, (before) => handOverdueToAgent(watchWindows(before, facts, ctx.now()), ctx.now()));
}

/**
 * What the plan of each ticket in `keys` names in its `## After-merge checks` section, by ticket. A bullet the board would refuse today (a plan attached earlier may name the session) is left out and its line runs as an
 * agent's; a plan that cannot be read names nothing, and is logged. A check is never held back unlisted.
 *
 * @param ctx the pool's context
 * @param keys the tickets whose plans are read
 */
function plansOf(ctx: PoolContext, keys: ReadonlySet<string>): Map<string, readonly PlannedCheck[]> {
  const planned = new Map<string, readonly PlannedCheck[]>();
  for (const key of keys) {
    const read = attempt(() => plannedChecksLeniently([...planTexts(ctx, key)]));
    if (read.ok) planned.set(key, read.value);
    else log(`${key}: ${messageOf(read.error)}, so its After-merge checks run as agent checks`);
  }
  return planned;
}

/** The lines of this host's doctor are read at most this often: the doctor looks at services and the plugins, which a sweep each minute should not. */
const DOCTOR_EVERY_MS = 10 * 60_000;
/** The most recent runs of a branch whose conclusion the sweep reads for a `ci-history` watch. */
const CI_RUNS_READ = 20;

/** A completed run as the sweep read it once: its workflow's name, and the sighting of it when it failed. A completed run's conclusion does not change, so it is not read again. */
type ReadRun = Readonly<{ name: string; failure: Sighting | null }>;

/** One read of this host's doctor: when it began, and its lines, null when it could not run. */
type DoctorRead = Readonly<{ at: number; lines: readonly DoctorLine[] | null }>;

/** What the sweep last read of this host's doctor, and the completed runs it has read. */
type SweepMemory = { doctor: DoctorRead | null; runs: Map<string, ReadRun>; branches: Map<string, { at: number; runs: readonly BranchCiRun[] }>; stacks: Map<string, KeptSettles> };
const memory = new WeakMap<PoolContext, SweepMemory>();
const memoryOf = (ctx: PoolContext): SweepMemory => {
  const held = memory.get(ctx) ?? { doctor: null, runs: new Map(), branches: new Map(), stacks: new Map() };
  memory.set(ctx, held);
  return held;
};

/**
 * Whether `host` names the machine the board runs on, which is the one doctor it can read.
 *
 * @param host the host a check names
 */
const isThisHost = (host: string): boolean => ["here", "this", "localhost", hostname().toLowerCase()].includes(host.toLowerCase());

/** A branch's workflow runs are listed at most this often: the listing is one call to the code host for each watch, each minute. */
const BRANCH_RUNS_EVERY_MS = 5 * 60_000;

/**
 * The key a `ci-history` watch's failures are held under.
 *
 * @param repository the repository the watch names
 * @param workflow the workflow the watch names
 * @param branch the branch the watch names, if any
 */
const ciKey = (repository: string, workflow: string, branch: string | undefined): string => JSON.stringify([repository, workflow, branch]);

/**
 * What the board reads to pass or fail a watched check: the dependency sweep's file, read only while a check watches it (null when none does, or it cannot be read), the queue, a pull request's review through the code host, and, for the
 * windowed specs and only while one watches them, the code host's failed runs and the stacked pull requests it says were settled, this host's doctor, the CI ledger, the instance's minutes and draw reports and whether a ticket's change is installed. The releases of a repository have no reader on this host: a `release-assets` window the
 * board cannot read is handed to an agent when it closes. The code host answers a promise, and the readers of the facts are pure, so what the open checks name is read here, once, before they look. Watches share what was read of a run, so a run is read once.
 *
 * @param ctx the pool's context: its code host, settings, runs and clock
 * @param file the checks file as it is now
 * @param installed says whether a check's change is installed on this host
 */
async function observeFacts(ctx: PoolContext, file: ChecksFile, installed: Installed): Promise<ObserveFacts> {
  const reads = await readFacts(ctx, file, installed);
  return { ...factsOf(ctx, file, reads), installed };
}

async function readFacts(ctx: PoolContext, file: ChecksFile, installed: Installed) {
  const { codeHost, settings, now } = ctx;
  const sources = watchedSources(file);
  const doctor = sources.has("doctor") ? await hostDoctor(ctx) : null;
  const ledger = sources.has("ci-total") ? ciLedger(ciDaysPath(settings.stateDir), now()) : null;
  const loop = sources.has("loop-hour") ? loopReadings(settings.stateDir) : null;
  const reviews = new Map(await Promise.all(watchedReviewUrls(file).map(async (url) => [url, await reviewOn(codeHost, url)] as const)));
  const failures = await ciFailuresOf(ctx, file, installed);
  const stacks = await stacksOf(ctx, file, installed);
  return { doctor, ledger, loop, reviews, failures, stacks };
}

/** Whether a check's change is in the release this board runs. */
type Installed = (check: CheckRecord) => boolean;

type FactReads = Awaited<ReturnType<typeof readFacts>>;

function factsOf(ctx: PoolContext, file: ChecksFile, reads: FactReads): Omit<ObserveFacts, "installed"> {
  const { settings, store } = ctx;
  return {
    dependencyTickets: watchesSweep(file) ? dependencyTickets(join(dirname(afterMergeChecksPath(settings.stateDir)), DEPENDENCY_TICKETS_FILE)) : null,
    queue: store.get(),
    ...lookupsOf(reads),
    doctorReadAt: reads.doctor?.at,
  };
}

function lookupsOf({ doctor, ledger, loop, reviews, failures, stacks }: FactReads): Pick<ObserveFacts, "reviewOn" | "ciFailures" | "stackSettles" | "doctor" | "ciLedger" | "loopReadings"> {
  return {
    reviewOn: (url) => reviews.get(url) ?? null,
    ciFailures: (repository, workflow, branch) => failures.get(ciKey(repository, workflow, branch)) ?? null,
    stackSettles: (repository) => stacks.get(repository) ?? null,
    doctor: (host) => (isThisHost(host) ? doctor?.lines ?? null : null),
    ciLedger: () => ledger,
    loopReadings: () => loop,
  };
}

async function ciFailuresOf(ctx: PoolContext, file: ChecksFile, installed: Installed): Promise<Map<string, readonly Sighting[] | null>> {
  const failures = new Map<string, readonly Sighting[] | null>();
  for (const { repository, workflow, branch } of watchedCiHistories(file, installed)) failures.set(ciKey(repository, workflow, branch), await ciFailuresSaid({ ctx, repository, workflow, branch }));
  return failures;
}

async function stacksOf(ctx: PoolContext, file: ChecksFile, installed: Installed): Promise<Map<string, readonly StackSettle[] | null>> {
  const { codeHost, now } = ctx;
  const stacks = new Map<string, readonly StackSettle[] | null>();
  for (const { repository, since } of watchedStackMerges(file, now(), installed)) stacks.set(repository, await stackSettlesSaid({ codeHost, kept: memoryOf(ctx).stacks, now }, repository, since));
  return stacks;
}

type CiWatch = { ctx: PoolContext; repository: string; workflow: string; branch: string | undefined };

/**
 * {@link ciFailures}, with a read that failed said and read as no sighting the host could give.
 *
 * @param watch the pool's context, and the repository, workflow and branch whose runs are read
 */
async function ciFailuresSaid(watch: CiWatch): Promise<readonly Sighting[] | null> {
  const { repository } = watch;
  try {
    return await ciFailures(watch);
  } catch (err) {
    log(`the code host's runs of ${repository} could not be read for the After-merge checks that watch them: ${messageOf(err)}`);
    return null;
  }
}

/** The failed runs of the workflow `workflow` of `repository`'s branch, as sightings, through the code host's two optional reads of a run; null when the host reads neither. A completed run is read once.
 *
 * @param watch the pool's context, and the repository, workflow and branch whose runs are read
 */
async function ciFailures(watch: CiWatch): Promise<readonly Sighting[] | null> {
  const { ctx, repository, branch } = watch;
  const { codeHost } = ctx;
  if (codeHost.readBranchCi === undefined || codeHost.readCiRun === undefined) return null;
  const runs = await branchRuns(ctx, repository, branch ?? "main");
  if (runs === null) return null;
  return failedSightings(watch, runs);
}

async function failedSightings(watch: CiWatch, runs: readonly BranchCiRun[]): Promise<Sighting[] | null> {
  const { ctx, repository, workflow, branch } = watch;
  const { codeHost } = ctx;
  const known = memoryOf(ctx).runs;
  const sightings: Sighting[] = [];
  for (const run of runs.filter((each) => each.status === "completed").slice(0, CI_RUNS_READ)) {
    const read = await rememberCiRun({ codeHost, repository, run, branch, known });
    if (read !== null) sightings.push(...namedFailures(read, workflow));
    else return null;
  }
  return sightings;
}

function namedFailures(read: ReadRun, workflow: string): Sighting[] {
  return read.failure !== null && read.name.toLowerCase().includes(workflow.toLowerCase()) ? [read.failure] : [];
}

async function rememberCiRun({ codeHost, repository, run, branch, known }: { codeHost: Pick<CodeHost, "readCiRun">; repository: string; run: BranchCiRun; branch: string | undefined; known: Map<string, ReadRun>; }): Promise<ReadRun | null> {
  const { readCiRun } = codeHost;
  if (readCiRun === undefined) return null;
  const key = `${repository}#${run.id}`;
  const kept = known.get(key);
  if (kept !== undefined) return kept;
  const ci = await readCiRun(repository, run.id);
  if (ci === null) return null;
  const read = { name: ci.name, failure: ci.conclusion === "failure" ? { id: key, at: Date.parse(run.createdAt), text: `${ci.name} run ${ci.url} failed on ${branch ?? "main"}` } : null };
  known.set(key, read);
  return read;
}

/**
 * The workflow runs of a branch, kept for {@link BRANCH_RUNS_EVERY_MS}; null when the host could not list them.
 *
 * @param ctx the pool's context
 * @param repository the repository whose runs are listed
 * @param branch the branch whose runs are listed
 */
async function branchRuns(ctx: PoolContext, repository: string, branch: string): Promise<readonly BranchCiRun[] | null> {
  const kept = memoryOf(ctx).branches;
  const key = `${repository}@${branch}`;
  const held = kept.get(key);
  if (held !== undefined && ctx.now() - held.at < BRANCH_RUNS_EVERY_MS) return held.runs;
  const runs = (await ctx.codeHost.readBranchCi?.(repository, branch, new Map())) ?? null;
  if (runs !== null) kept.set(key, { at: ctx.now(), runs });
  return runs;
}

/**
 * The review standing on the head of the pull request at `url`, or null when there is none or it cannot be read.
 *
 * @param codeHost the code host that reads the review
 * @param url the pull request's address
 */
async function reviewOn(codeHost: PoolContext["codeHost"], url: string): Promise<ReturnType<typeof reviewOnHead>> {
  try {
    const state = await codeHost.readReviewState(url);
    return state === null ? null : reviewOnHead(state);
  } catch {
    return null;
  }
}

/**
 * This host's doctor for `ctx`, read now, stamped with when the read began (what it says is no newer than that) and kept for {@link DOCTOR_EVERY_MS}: `diagnose`, as `atomaut doctor` prints it, run in a child so its spawns never hold the board's loop. The lines come with the time of their own read; they are null when it could not run.
 *
 * @param ctx the pool's context
 */
async function hostDoctor(ctx: PoolContext): Promise<DoctorRead> {
  const held = memoryOf(ctx);
  if (held.doctor !== null && ctx.now() - held.doctor.at < DOCTOR_EVERY_MS) return held.doctor;
  const startedAt = ctx.now();
  const read = await hostDoctorLines(realExecAsync);
  const lines = "lines" in read ? read.lines : null;
  if ("failure" in read) log(`the host's doctor could not be read for the After-merge checks that watch it: ${read.failure}`);
  held.doctor = { at: startedAt, lines };
  return held.doctor;
}

/**
 * The CI ledger at `path`, one begun at `now` when there is no file, or null when its file cannot be read, which is logged: no check is judged on a file the board could not read.
 *
 * @param path the ledger's file
 * @param now the time a new ledger begins at
 */
function ciLedger(path: string, now: number): CiLedger | null {
  try {
    return loadLedger(path) ?? emptyLedger(now);
  } catch (err) {
    log(`the CI ledger ${path} could not be read for the After-merge checks that watch it: ${messageOf(err)}`);
    return null;
  }
}

/**
 * What a `loop-hour` watch of the board in `stateDir` is judged on, or null when a file of it cannot be read, which is logged: no check is judged on a file the board could not read.
 *
 * @param stateDir the board's state folder
 */
function loopReadings(stateDir: string): ReturnType<typeof loadLoopReadings> | null {
  try {
    return loadLoopReadings(stateDir);
  } catch (err) {
    log(`the instance's minute record and draw reports in ${stateDir} could not be read for the After-merge checks that watch them: ${messageOf(err)}`);
    return null;
  }
}

/**
 * The dependency sweep's requests by key, or null when its file cannot be read, which is logged: no check is passed or begins to watch on a file the board could not read.
 *
 * @param path the dependency sweep's file
 */
function dependencyTickets(path: string): ObserveFacts["dependencyTickets"] {
  try {
    return loadState(path).tickets;
  } catch (err) {
    log(`the dependency sweep's ${path} could not be read for the After-merge checks that watch it: ${messageOf(err)}`);
    return null;
  }
}

/**
 * Post each of the closes `ids` names on its ticket, in the checks file at `path`. A post is claimed on the file as it is now before it is sent, so a sweep beside this one never posts it too, and released when it fails, so the next sweep
 * tries again. A tracker that cannot comment keeps the close on the board alone, and the log says so once. So does a ticket the tracker does not have, which the guard of `ctx`'s board says.
 *
 * @param ctx the pool's context
 * @param path the checks file
 * @param ids the checks to post
 */
async function postCloses(ctx: PoolContext, path: string, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    if (ctx.source.comment === undefined) noteUnpostable(path, id);
    else await claimAndPostClose(ctx, path, id);
  }
}

function noteUnpostable(path: string, id: string): void {
  const check = changeChecks(path, (before) => markUnpostable(before, id)).checks[id];
  log(`${check.key}: its After-merge check ${id} closed ${check.state} on the board; this tracker cannot post it as a comment`);
}

async function claimAndPostClose(ctx: PoolContext, path: string, id: string): Promise<void> {
  const current = loadChecks(path);
  const claimed = claimPost(current, id);
  if (claimed === current) return;
  saveChecks(path, claimed);
  await sendClose(ctx, path, claimed.checks[id]);
}

/**
 * Send the claimed close `check` of the file at `path` to its ticket, through the tracker of `ctx`.
 *
 * @param ctx the pool's context
 * @param path the checks file
 * @param check the claimed close to send
 */
async function sendClose(ctx: PoolContext, path: string, check: CheckRecord): Promise<void> {
  const { source, settings, now } = ctx;
  try {
    const post = () => source.comment!(check.key, closeComment(check));
    if ((await postOnTicket(boardGuard(settings.stateDir, now), check.key, post)) === GONE) changeChecks(path, (file) => markUnpostable(file, check.id));
  } catch (err) {
    changeChecks(path, (file) => releasePost(file, check.id));
    log(errorLine(`${check.key}: its After-merge check ${check.id} could not be posted as a comment, and is tried again at the next refresh: ${messageOf(err)}`, { code: "tracker-comment-failed", ticket: check.key }));
  }
}
