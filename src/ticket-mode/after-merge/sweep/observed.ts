// @ts-check
/**
 * Each check the board watches, looked at: what is read for it, and the passes and failures the board records.
 */
import { hostname } from "node:os";
import { dirname, join } from "node:path";

import { realExecAsync } from "../../../plugins/active.ts";
import { ciDaysPath, emptyLedger, loadLedger } from "../../ci-spend/ledger.ts";
import type { CiLedger } from "../../ci-spend/ledger.types.ts";
import { DEPENDENCY_TICKETS_FILE } from "../../dependency-updates/board.ts";
import { loadState } from "../../dependency-updates/filed.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf } from "../../pool/pool-state.ts";
import { reviewOnHead } from "../../wait-on/wait-read/pull-request.ts";
import type { ChecksFile } from "../checks.ts";
import { handOverdueToAgent } from "../dispatch.ts";
import { adoptChecks } from "../observe/adopted.ts";
import { closeObserved, filedKeys, isSweepWatched, observedChecks, watchedReviewUrls, withFiledBaselines } from "../observe/event-checks.ts";
import { hostDoctorLines } from "../observe/host-doctor.ts";
import type { ObserveFacts } from "../observe/watch-model.types.ts";
import { watchedSources,watchWindows } from "../observe/window-steps.ts";
import { afterMergeChecksPath, changeChecks, loadLoopReadings } from "../store.ts";
import type { DoctorRead, Installed } from "../sweep.types.ts";
import { ciFailuresOf, ciKey, stacksOf } from "./ci-history.ts";
import { memoryOf } from "./memory.ts";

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
export async function closeWhatTheBoardSaw(context: PoolContext, path: string, isChangeInstalled: Installed): Promise<void> {
  const file = changeChecks(path, (before) => adoptChecks(before, context.now()));
  const facts = await observeFacts(context, file, isChangeInstalled);
  const { dependencyTickets } = facts;
  const watched = dependencyTickets === null ? file : changeChecks(path, (before) => withFiledBaselines(before, filedKeys(dependencyTickets)));
  const passes = observedChecks(watched, facts);
  if (passes.length > 0) changeChecks(path, (before) => closeObserved(before, passes, context.now()));
  changeChecks(path, (before) => handOverdueToAgent(watchWindows(before, facts, context.now()), context.now()));
}

/** The lines of this host's doctor are read at most this often: the doctor looks at services and the plugins, which a sweep each minute should not. */
const DOCTOR_EVERY_MS = 10 * 60_000;

/**
 * Whether `host` names the machine the board runs on, which is the one doctor it can read.
 *
 * @param host the host a check names
 */
const isThisHost = (host: string): boolean => ["here", "this", "localhost", hostname().toLowerCase()].includes(host.toLowerCase());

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
