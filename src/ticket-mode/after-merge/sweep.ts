// @ts-check
import { hostname } from "node:os";
import { dirname, join } from "node:path";

import { attempt, attemptAsync } from "../../lib/attempt.ts";
import { realExecAsync } from "../../plugins/active.ts";
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { StackSettle } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { ciDaysPath, emptyLedger, loadLedger } from "../ci-spend/ledger.ts";
import type { CiLedger } from "../ci-spend/ledger.types.ts";
import { DEPENDENCY_TICKETS_FILE } from "../dependency-updates/board.ts";
import { loadState } from "../dependency-updates/filed.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import { boardGuard } from "../missing-tickets/board.ts";
import { GONE, postOnTicket } from "../missing-tickets/post.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { toolPinOf } from "../pool-prepare/pool-pin.ts";
import { currentPlanText } from "../pool-ticket-text/pool-ticket-text.ts";
import { queueCheckRuns } from "../pool-tracker/pool-check-runs.ts";
import { fileCapabilityRequests, fileFollowUps } from "../pool-tracker/pool-check-runs/board-requests.ts";
import { syncCheckWork } from "../pool-tracker/pool-check-work.ts";
import { readAnswered, readMissed, readsOf } from "../repeated-reads/board-reads.ts";
import { reviewOnHead } from "../wait-on/wait-read/pull-request.ts";
import { adoptChecks } from "./adopted.ts";
import { routeParked } from "./capability.ts";
import type { CheckRunner } from "./capability.types.ts";
import type { CheckRecord, ChecksFile } from "./checks.ts";
import type { PlannedCheck } from "./checks.types.ts";
import { claimPost, closeComment, markUnpostable, releasePost, unpostedChecks } from "./checks/posting.ts";
import { listedIds, pruneChecks, seedChecks, ticketsToSeed } from "./checks/seeding.ts";
import { handOverdueToAgent, markOverdue, markShownToPerson } from "./dispatch.ts";
import { hostDoctorLines } from "./host-doctor.ts";
import { heldBySweep, isInstalled, mergesIn, otherRepositoryOf, ownRepositoryOf } from "./installed.ts";
import type { InstalledReads, Merge } from "./installed.types.ts";
import { checkRunnersOf, refreshJournalHosts } from "./journal-runners.ts";
import { closeObserved, filedKeys, isSweepWatched, observedChecks, watchedCiHistories, watchedReviewUrls, watchedStackMerges, withFiledBaselines } from "./observe/event-checks.ts";
import { isWindowed } from "./observe/watch-model.ts";
import type { ObserveFacts, Sighting } from "./observe/watch-model.types.ts";
import { watchedSources, watchWindows } from "./observe/window-steps.ts";
import { plannedChecksLeniently } from "./plan-section.ts";
import { emptyReleaseMemory, releaseReading } from "./release-reading.ts";
import type { Released } from "./release-reading.types.ts";
import { stackSettlesSaid } from "./stack-settles-read.ts";
import { afterMergeChecksPath, changeChecks, loadChecks, loadLoopReadings, saveChecks } from "./store.ts";
import type { CiWatch, CommentingContext, DoctorRead, Installed, ReadRun, ReleaseWaits, RememberCiRunRequest, SweepMemory, SweepReadings } from "./sweep.types.ts";
import { awaitedReleases, dueByEvent, mergeAmong } from "./wait-event.ts";
import type { EventFacts } from "./wait-event.types.ts";

/**
 * One sweep, run at the end of each tracker refresh: every After-merge line a run listed that has no record yet becomes an open check, with what its ticket's plan says of it, so a check outlives its run's
 * dismissal; the closed checks no run lists any more are dropped after 30 days; each check the board watches is looked at (passed on the event it names, failed on the first breach of its window, passed when the window closes
 * clean, or handed to an agent when it cannot say); each Needs-you check is shown to the person; the checks that need a verifier run or the one-time migration are given to one; the follow-up of a failed check of the org's
 * is filed; a postponed check whose event has happened is made due (HEY-469); the ticket for the work a check needs first is filed and queued, and its completion sends the check back to a verifier run; and each close not posted yet is posted on its ticket. A file that cannot be read changes nothing, and is logged.
 *
 * @param context the pool's context: its runs, settings and clock
 */
export async function syncAfterMergeChecks(context: PoolContext): Promise<void> {
  const { settings } = context;
  const path = afterMergeChecksPath(settings.stateDir);
  await refreshJournalHosts(context);
  const swept = await attemptAsync(() => sweepChecksFile(context, path));
  if (!swept.ok) log(`the After-merge checks in ${path} could not be swept: ${messageOf(swept.error)}`);
}

async function sweepChecksFile(context: PoolContext, path: string): Promise<void> {
  const { now } = context;
  const { isChangeInstalled, events } = await sweepReadings(context, seedListedChecks(context));
  await closeWhatTheBoardSaw(context, path, isChangeInstalled);
  changeChecks(path, (before) => markOverdue(markShownToPerson(before, now()), now()));
  changeChecks(path, (before) => dueByEvent(before, events, now()));
  queueCheckRuns(context, isChangeInstalled);
  fileFollowUps(context, followUpsSaid);
  await syncCheckWork(context);
  fileCapabilityRequests(context, capabilitiesSaid);
  await postCloses(context, path, unpostedChecks(loadChecks(path)).map(({ id }) => id));
}

/**
 * Copy every After-merge line a run of `context` listed that has no check yet into one, with what its ticket's plan says of it, and drop the closed checks no run lists any more. Returns the file as it now is, and THROWS when it
 * cannot be read. The comment that lists a merged run's checks calls it first, so it can say who runs each.
 *
 * @param context the pool's context: its runs, settings and clock
 */
export function seedListedChecks(context: PoolContext): ChecksFile {
  const { settings, store, now } = context;
  const path = afterMergeChecksPath(settings.stateDir);
  const runs = store.get().entries;
  const planned = plansOf(context, ticketsToSeed(loadChecks(path), runs));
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
 * What one sweep reads before it judges a check: whether a check's change is in a release installed on this host, from the run log, the tool folder this instance runs from, the running version's history and the releases of the other repositories the open checks of `file` wait on;
 * and the events the postponed checks wait for (HEY-469), from the merges of every run log and the same releases and history.
 * An `agent` check with a `dueAt` reads as installed: one is set only after its change did, so a read that fails later never sends it back to wait.
 *
 * @param context the pool's context, whose run log, tool folder and code host are read
 * @param file the checks file, whose open checks the sweep asks about
 */
async function sweepReadings(context: PoolContext, file: ChecksFile): Promise<SweepReadings> {
  const sources = { toolRoot: toolPinOf(context).toolRoot, merges: (key: string) => mergesIn(context.store.get().runLog?.[key]) };
  const keys = Object.values(file.checks).flatMap(({ state, key }) => (state === "open" ? [key] : []));
  const waiting = Object.values(asThisSweepLeaves(file, context.now(), checkRunnersOf(context)).checks).filter(isAwaitingInstall);
  const mergeOf = recordedMergeOf(context);
  const awaited = awaitedReleases(file, mergeOf, context.now());
  const released = await releasedBySweep(context, sources, { waiting, awaited });
  const held = await heldBySweep(sources, keys, awaited);
  const reads: InstalledReads = { ...sources, now: context.now, held, released };
  const isChangeInstalled: Installed = (check) => (check.runner === "agent" && check.dueAt !== undefined) || isInstalled(reads, check.key);
  return { isChangeInstalled, events: eventFacts(reads, mergeOf) };
}

/** The repository the tool in `toolRoot` was installed from, or null when there is no tool folder or it names none. */
const toolRepositoryOf = (toolRoot: string | undefined): string | null => (toolRoot === undefined ? null : ownRepositoryOf(toolRoot));

/** The merge of the pull request at an address, as any run log of `context` records it. */
function recordedMergeOf(context: PoolContext): EventFacts["mergeOf"] {
  const recorded = Object.values(context.store.get().runLog ?? {}).flatMap(mergesIn);
  return (url) => mergeAmong(recorded, url);
}

/** The events a sweep knows, with each merge as `mergeOf` finds it: one into the repository of `toolRoot` is released once the running version holds its commit (`held`), any other once a release does (`released`), and never by the hour. */
function eventFacts({ toolRoot, held, released }: InstalledReads, mergeOf: EventFacts["mergeOf"]): EventFacts {
  const own = toolRepositoryOf(toolRoot);
  const isReleased = (merge: Merge): boolean => otherRepositoryOf(merge, own) === null ? merge.commit !== undefined && held.has(merge.commit) : released?.(merge) === true;
  return { mergeOf, isReleased };
}

/** The checks of `file` as the sweep will leave them at `now` before it gives any to a run: routed to one of `runners`, or handed to an agent. One of those waits for its release in this sweep. PURE. */
const asThisSweepLeaves = (file: ChecksFile, now: number, runners: readonly CheckRunner[]): ChecksFile => handOverdueToAgent(routeParked(file, runners), now);

/** Whether a check waits for its change to be installed: its `state` is open, and it is an `agent` check (`runner`) no run holds (`verifier`) or has scheduled (`dueAt`) and no capability parks (`needs`), or a windowed `board` watch (`observe`) that has not begun. An event the board watches for waits for no install. PURE. */
function isAwaitingInstall({ state, runner, dueAt, verifier, needs, observe }: CheckRecord): boolean {
  if (state !== "open") return false;
  if (runner === "board") return observe !== undefined && isWindowed(observe.spec) && observe.began === undefined;
  const isParked = needs !== undefined && needs.routedTo === undefined;
  return runner === "agent" && dueAt === undefined && (verifier?.run ?? null) === null && !isParked;
}

/** What the releases of the other repositories say of the merges of the `waiting` checks and of the `awaited` merges, read through the code host of `context`; `toolRoot` names the tool's own repository, and `merges` the merges of a ticket. */
function releasedBySweep(context: PoolContext, { toolRoot, merges }: Pick<InstalledReads, "toolRoot" | "merges">, { waiting, awaited }: ReleaseWaits): Promise<Released> {
  const { codeHost, now } = context;
  const own = toolRepositoryOf(toolRoot);
  return releaseReading({ codeHost, memory: memoryOf(context).releases, now, reads: readsOf(context), own }, waiting.flatMap(({ key }) => merges(key)), awaited);
}

/**
 * Pass each check the board watches and saw happen, with its evidence, after recording the dependency sweep's filed tickets on each `sweep-ticket` check that began to watch in this sweep, so only a ticket filed
 * later passes it. Then each windowed check is looked at once: failed on the first breach, passed when its window closes clean, handed to an agent when the board cannot say; and an event the board waited a week for
 * and did not see hands its check to an agent.
 * An adopted check is made the board's before anything is read, so its source is read in this sweep.
 *
 * @param context the pool's context
 * @param path the checks file
 * @param isChangeInstalled says whether a check's change is installed on this host
 */
async function closeWhatTheBoardSaw(context: PoolContext, path: string, isChangeInstalled: Installed): Promise<void> {
  const file = changeChecks(path, (before) => adoptChecks(before, context.now()));
  const facts = await observeFacts(context, file, isChangeInstalled);
  const { dependencyTickets } = facts;
  const watched = dependencyTickets === null ? file : changeChecks(path, (before) => withFiledBaselines(before, filedKeys(dependencyTickets)));
  const passes = observedChecks(watched, facts);
  if (passes.length > 0) changeChecks(path, (before) => closeObserved(before, passes, context.now()));
  changeChecks(path, (before) => handOverdueToAgent(watchWindows(before, facts, context.now()), context.now()));
}

/**
 * What the plan of each ticket in `keys` names in its `## After-merge checks` section, by ticket. A bullet the board would refuse today (a plan attached earlier may name the session) is left out and its line runs as an
 * agent's; a plan that cannot be read names nothing, and is logged. A check is never held back unlisted.
 *
 * @param context the pool's context
 * @param keys the tickets whose plans are read
 */
function plansOf(context: PoolContext, keys: ReadonlySet<string>): Map<string, readonly PlannedCheck[]> {
  const planned = new Map<string, readonly PlannedCheck[]>();
  for (const key of keys) {
    const read = attempt(() => plannedChecksLeniently([currentPlanText(context, key)].filter((text) => text !== null)));
    if (read.ok) planned.set(key, read.value);
    else log(`${key}: ${messageOf(read.error)}, so its After-merge checks run as agent checks`);
  }
  return planned;
}

/** The lines of this host's doctor are read at most this often: the doctor looks at services and the plugins, which a sweep each minute should not. */
const DOCTOR_EVERY_MS = 10 * 60_000;
/** The most recent runs of a branch whose conclusion the sweep reads for a `ci-history` watch. */
const CI_RUNS_READ = 20;

const memory = new WeakMap<PoolContext, SweepMemory>();
const memoryOf = (context: PoolContext): SweepMemory => {
  const held = memory.get(context) ?? { doctor: null, runs: new Map(), branches: new Map(), stacks: new Map(), releases: emptyReleaseMemory() };
  memory.set(context, held);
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
 * windowed specs and only while one watches them, the code host's failed runs and the stacked pull requests it says were settled, this host's doctor, the CI ledger, the instance's minutes and draw reports and whether a ticket's change is installed. The board reads no release's assets: a `release-assets` window the
 * board cannot read is handed to an agent when it closes. The code host answers a promise, and the readers of the facts are pure, so what the open checks name is read here, once, before they look. Watches share what was read of a run, so a run is read once.
 *
 * @param context the pool's context: its code host, settings, runs and clock
 * @param file the checks file as it is now
 * @param isChangeInstalled says whether a check's change is installed on this host
 */
async function observeFacts(context: PoolContext, file: ChecksFile, isChangeInstalled: Installed): Promise<ObserveFacts> {
  const reads = await readFacts(context, file, isChangeInstalled);
  return { ...factsOf(context, file, reads), installed: isChangeInstalled };
}

async function readFacts(context: PoolContext, file: ChecksFile, isChangeInstalled: Installed) {
  const { codeHost, settings, now } = context;
  const sources = watchedSources(file);
  const doctor = sources.has("doctor") ? await hostDoctor(context) : null;
  const ledger = sources.has("ci-total") ? ciLedger(ciDaysPath(settings.stateDir), now()) : null;
  const loop = sources.has("loop-hour") ? loopReadings(settings.stateDir) : null;
  const reviews = new Map(await Promise.all(watchedReviewUrls(file).map(async (url) => [url, await reviewOn(codeHost, url)] as const)));
  const failures = await ciFailuresOf(context, file, isChangeInstalled);
  const stacks = await stacksOf(context, file, isChangeInstalled);
  return { doctor, ledger, loop, reviews, failures, stacks };
}

type FactReads = Awaited<ReturnType<typeof readFacts>>;

function factsOf(context: PoolContext, file: ChecksFile, reads: FactReads): Omit<ObserveFacts, "installed"> {
  const { settings, store } = context;
  const dependencyPath = join(dirname(afterMergeChecksPath(settings.stateDir)), DEPENDENCY_TICKETS_FILE);
  return {
    dependencyTickets: isSweepWatched(file) ? dependencyTickets(dependencyPath) : null,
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

async function ciFailuresOf(context: PoolContext, file: ChecksFile, isChangeInstalled: Installed): Promise<Map<string, readonly Sighting[] | null>> {
  const failures = new Map<string, readonly Sighting[] | null>();
  for (const { repository, workflow, branch } of watchedCiHistories(file, isChangeInstalled)) failures.set(ciKey(repository, workflow, branch), await ciFailuresSaid({ context, repository, workflow, branch }));
  return failures;
}

async function stacksOf(context: PoolContext, file: ChecksFile, isChangeInstalled: Installed): Promise<Map<string, readonly StackSettle[] | null>> {
  const { codeHost, now } = context;
  const stacks = new Map<string, readonly StackSettle[] | null>();
  for (const { repository, since } of watchedStackMerges(file, now(), isChangeInstalled)) stacks.set(repository, await stackSettlesSaid({ codeHost, kept: memoryOf(context).stacks, now, reads: readsOf(context) }, repository, since));
  return stacks;
}

/**
 * {@link ciFailures}, with a read that failed said and read as no sighting the host could give.
 *
 * @param watch the pool's context, and the repository, workflow and branch whose runs are read
 */
async function ciFailuresSaid(watch: CiWatch): Promise<readonly Sighting[] | null> {
  const { context, repository, workflow, branch } = watch;
  const key = `after-merge-runs ${ciKey(repository, workflow, branch)}`;
  try {
    return await answeredSightings(watch, key);
  } catch (error) {
    readMissed(context, { key, service: "github", words: `the code host's runs of ${repository} could not be read for the After-merge checks that watch them: ${messageOf(error)}`, undone: "After-merge checks that watch runs or stacks stay open" });
    return null;
  }
}

/** {@link ciFailures} of `watch`, telling the rule of repeated reads that the read counted under `key` answered. */
async function answeredSightings(watch: CiWatch, key: string): Promise<readonly Sighting[] | null> {
  const sightings = await ciFailures(watch);
  if (sightings !== null) readAnswered(watch.context, key);
  return sightings;
}

/** The failed runs of the workflow `workflow` of `repository`'s branch, as sightings, through the code host's two optional reads of a run; null when the host reads neither. A completed run is read once.
 *
 * @param watch the pool's context, and the repository, workflow and branch whose runs are read
 */
async function ciFailures(watch: CiWatch): Promise<readonly Sighting[] | null> {
  const { context, repository, branch = "main" } = watch;
  const { codeHost } = context;
  if (codeHost.readBranchCi === undefined || codeHost.readCiRun === undefined) return null;
  const runs = await branchRuns(context, repository, branch);
  if (runs === null) return null;
  return failedSightings(watch, runs);
}

async function failedSightings(watch: CiWatch, runs: readonly BranchCiRun[]): Promise<Sighting[] | null> {
  const sightings: Sighting[] = [];
  const completed = runs.filter((each) => each.status === "completed").slice(0, CI_RUNS_READ);
  for await (const failures of failuresOfEach(watch, completed)) {
    if (failures === null) return null;
    sightings.push(...failures);
  }
  return sightings;
}

/** The named failures of each of `runs` on the branch `watch` follows, or null for one that cannot be read. A run is read only when it is asked for, so none is read after the caller stops. */
async function* failuresOfEach(watch: CiWatch, runs: readonly BranchCiRun[]): AsyncGenerator<Sighting[] | null> {
  const { context, repository, workflow, branch } = watch;
  const { codeHost } = context;
  for (const run of runs) {
    const read = await rememberCiRun({ codeHost, repository, run, branch, known: memoryOf(context).runs });
    yield read === null ? null : namedFailures(read, workflow);
  }
}

function namedFailures(read: ReadRun, workflow: string): Sighting[] {
  return read.failure !== null && read.name.toLowerCase().includes(workflow.toLowerCase()) ? [read.failure] : [];
}

async function rememberCiRun({ codeHost, repository, run, branch = "main", known }: RememberCiRunRequest): Promise<ReadRun | null> {
  const { readCiRun } = codeHost;
  if (readCiRun === undefined) return null;
  const key = `${repository}#${run.id}`;
  const kept = known.get(key);
  if (kept !== undefined) return kept;
  const ci = await readCiRun(repository, run.id);
  if (ci === null) return null;
  const read = { name: ci.name, failure: ci.conclusion === "failure" ? { id: key, at: Date.parse(run.createdAt), text: `${ci.name} run ${ci.url} failed on ${branch}` } : null };
  known.set(key, read);
  return read;
}

/**
 * The workflow runs of a branch, kept for {@link BRANCH_RUNS_EVERY_MS}; null when the host could not list them.
 *
 * @param context the pool's context
 * @param repository the repository whose runs are listed
 * @param branch the branch whose runs are listed
 */
async function branchRuns(context: PoolContext, repository: string, branch: string): Promise<readonly BranchCiRun[] | null> {
  const kept = memoryOf(context).branches;
  const key = `${repository}@${branch}`;
  const held = kept.get(key);
  if (held !== undefined && context.now() - held.at < BRANCH_RUNS_EVERY_MS) return held.runs;
  const runs = (await context.codeHost.readBranchCi?.(repository, branch, new Map())) ?? null;
  if (runs !== null) kept.set(key, { at: context.now(), runs });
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
 * This host's doctor for `context`, read now, stamped with when the read began (what it says is no newer than that) and kept for {@link DOCTOR_EVERY_MS}: `diagnose`, as `atomaut doctor` prints it, run in a child so its spawns never hold the board's loop. The lines come with the time of their own read; they are null when it could not run.
 *
 * @param context the pool's context
 */
async function hostDoctor(context: PoolContext): Promise<DoctorRead> {
  const held = memoryOf(context);
  if (held.doctor !== null && context.now() - held.doctor.at < DOCTOR_EVERY_MS) return held.doctor;
  const startedAt = context.now();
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
  } catch (error) {
    log(`the CI ledger ${path} could not be read for the After-merge checks that watch it: ${messageOf(error)}`);
    return null;
  }
}

/**
 * What a `loop-hour` watch of the board in `stateDir` is judged on, or null when a file of it cannot be read, which is logged: no check is judged on a file the board could not read.
 *
 * @param stateDirectory the board's state folder
 */
function loopReadings(stateDirectory: string): ReturnType<typeof loadLoopReadings> | null {
  try {
    return loadLoopReadings(stateDirectory);
  } catch (error) {
    log(`the instance's minute record and draw reports in ${stateDirectory} could not be read for the After-merge checks that watch them: ${messageOf(error)}`);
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
  } catch (error) {
    log(`the dependency sweep's ${path} could not be read for the After-merge checks that watch it: ${messageOf(error)}`);
    return null;
  }
}

/**
 * Post each of the closes `ids` names on its ticket, in the checks file at `path`. A post is claimed on the file as it is now before it is sent, so a sweep beside this one never posts it too, and released when it fails, so the next sweep
 * tries again. A tracker that cannot comment keeps the close on the board alone, and the log says so once. So does a ticket the tracker does not have, which the guard of `context`'s board says.
 *
 * @param context the pool's context
 * @param path the checks file
 * @param ids the checks to post
 */
async function postCloses(context: PoolContext, path: string, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    if (canComment(context)) await claimAndPostClose(context, path, id);
    else noteUnpostable(path, id);
  }
}

/** Whether the tracker of `context`'s board can post a comment. */
export const canComment = (context: PoolContext): context is CommentingContext => hasFeatures(context.source, "comment");

function noteUnpostable(path: string, id: string): void {
  const check = changeChecks(path, (before) => markUnpostable(before, id)).checks[id];
  log(`${check.key}: its After-merge check ${id} closed ${check.state} on the board; this tracker cannot post it as a comment`);
}

async function claimAndPostClose(context: CommentingContext, path: string, id: string): Promise<void> {
  const current = loadChecks(path);
  const claimed = claimPost(current, id);
  if (claimed === current) return;
  saveChecks(path, claimed);
  await sendClose(context, path, claimed.checks[id]);
}

/**
 * Send the claimed close `check` of the file at `path` to its ticket, through the tracker of `context`.
 *
 * @param context the pool's context
 * @param path the checks file
 * @param check the claimed close to send
 */
async function sendClose(context: CommentingContext, path: string, check: CheckRecord): Promise<void> {
  const { source, settings, now } = context;
  try {
    const post = () => source.comment(check.key, closeComment(check));
    if ((await postOnTicket(boardGuard(settings.stateDir, now), check.key, post)) === GONE) changeChecks(path, (file) => markUnpostable(file, check.id));
  } catch (error) {
    changeChecks(path, (file) => releasePost(file, check.id));
    log(errorLine(`${check.key}: its After-merge check ${check.id} could not be posted as a comment, and is tried again at the next refresh: ${messageOf(error)}`, { code: "tracker-comment-failed", ticket: check.key }));
  }
}
