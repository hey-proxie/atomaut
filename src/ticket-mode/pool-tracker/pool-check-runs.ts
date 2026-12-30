// @ts-check

import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { CheckRecord, ChecksFile } from "../after-merge/checks.ts";
import { isUnmigrated } from "../after-merge/checks/standing.ts";
import { isAwaitingWindow, reopenClosedTooSoon, scheduleWindows } from "../after-merge/due/window.ts";
import { isToBeAdopted } from "../after-merge/observe/adopted.ts";
import { afterMergeChecksPath, changeChecks, loadChecks } from "../after-merge/store.ts";
import { verifierRequest } from "../after-merge/verify.ts";
import { isWaitingOnCapability, MAX_BOARD_CHECK_RUNS, MAX_RUN_TRIES, MIGRATION_BATCH, VERIFIER_EFFORT, VERIFIER_MODEL } from "../after-merge/verify/check-runs.ts";
import { evidencePlaces } from "../after-merge/verify/evidence-places.ts";
import { checkRunnersOf } from "../after-merge/verify/journal-runners.ts";
import { giveToAgent, unmigratedChecks } from "../after-merge/verify/migration-apply.ts";
import { migrationBriefSections, migrationRequest } from "../after-merge/verify/migration-brief.ts";
import { closeSpentRouted, routeWithTry } from "../after-merge/verify/spent-tries.ts";
import { verifierBriefSections } from "../after-merge/verify/verifier-brief.ts";
import { openWorkTitles } from "../after-merge/work.ts";
import { hereRunBrief } from "../check-here/brief.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import type { WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { queueWriter } from "../queue-store/queue.ts";
import type { InstalledTest, ReadyRun, Scheduling, VerifyBrief } from "./pool-check-runs.types.ts";
import { freshId, unfinishedCheckRuns, withVerifier } from "./pool-check-runs/check-run-records.ts";
import { dismissOldCheckRuns, settleEndedVerifiers } from "./pool-check-runs/ended-runs.ts";

/**
 * The brief of a check run, read from the checks as they stand when it starts. THROWS when the checks it is for are gone or already settled, which fails the run with that reason.
 * @param context the pool's context
 * @param run the check run to brief
 * @param directory the directory the run works in
 */
export function checkRunBrief(context: PoolContext, run: WriterRun, directory: string): string {
  if (run.mode === "here") return hereRunBrief(run, directory);
  const file = loadChecks(afterMergeChecksPath(context.settings.stateDir));
  const ids = run.checks ?? [];
  if (run.mode === "verify") return verifyRunBrief(file, ids[0], { directory, settings: context.settings });
  const waiting = ids.flatMap((id) => (file.checks[id] !== undefined && isUnmigrated(file.checks[id]) ? [file.checks[id]] : []));
  if (waiting.length === 0) throw new Error("none of this pass's After-merge checks waits for the migration any more");
  return migrationBriefSections(waiting, directory, context.now());
}

function verifyRunBrief(file: ChecksFile, id: string, { directory, settings }: VerifyBrief): string {
  const check = file.checks[id];
  if (check === undefined || check.state !== "open") throw new Error(`the After-merge check ${id} is no longer open`);
  return `${verifierBriefSections(check, directory, openWorkTitles(file))}\n\n${evidencePlaces(settings, check)}`;
}

/**
 * The file with the checks closed failed before their window could end opened again, the checks parked on a capability routed to a runner that has it (one with no try left gets one), and each check with a delay due that long after its change is installed. PURE.
 * @param file the checks file
 * @param by whether a check's change is installed, the time, and the runners parked checks are routed to
 */
const scheduled = (file: ChecksFile, by: Scheduling): ChecksFile => scheduleWindows(routeWithTry(reopenClosedTooSoon(file), by.runners), by.isInstalled, by.now);

/**
 * One pass over the checks the board runs by agents (A11-302). `isInstalled` says whether a check's change is in a release installed on this host: an `agent` check is given to a verifier run only then. A check whose run ended with no result is
 * given to another, and after {@link MAX_RUN_TRIES} runs is closed failed, saying how the last ended, which files a follow-up like any failure. So is a routed check that has no try left (`spent-tries.ts`). The checks still on the retired session runner are given to a migration pass, and after
 * {@link MAX_RUN_TRIES} passes to an agent. At most {@link MAX_BOARD_CHECK_RUNS} check runs are unfinished at once, and a free place goes to the run that carries the check listed longest ago, whichever kind it is (HEY-25). Each
 * open `agent` check no run holds then records why ({@link whyNoRun}).
 *
 * A check about a delay after release is scheduled first (A11-361): it is due that long after its change is installed, and is given to no run before (`window.ts`); a check closed failed before its window could end is opened again and
 * scheduled; a check parked on what this host lacks is routed to a runner that has it.
 * @param context the pool's context
 * @param isInstalled says whether a check's change is installed on this host
 */
export function queueCheckRuns(context: PoolContext, isInstalled: InstalledTest): void {
  const path = afterMergeChecksPath(context.settings.stateDir);
  changeChecks(path, (file) => scheduled(file, { isInstalled, now: context.now(), runners: checkRunnersOf(context) }));
  settleEndedVerifiers(context, path);
  changeChecks(path, (file) => closeSpentRouted(file, context.now()));
  handOverSpentMigrations(context, path);
  queueOldestFirst(context, [...migrationRuns(context, path), ...verifierRuns(context, path, isInstalled)]);
  changeChecks(path, (file) => withWhyNoRun(file, isInstalled, context.now()));
  dismissOldCheckRuns(context);
}

/** The `file` with each check's `waitingFor` as {@link whyNoRun} reads it at `now`, by what `isInstalled` says, and none where it gives none. Returns `file` itself when none changes.
 * @param file the checks file
 * @param isInstalled says whether a check's change is installed on this host
 * @param now the current time, in milliseconds
 */
function withWhyNoRun(file: ChecksFile, isInstalled: InstalledTest, now: number): ChecksFile {
  const changed = Object.values(file.checks).flatMap((check) => {
    const reason = whyNoRun(check, isInstalled, now);
    if (reason === check.waitingFor) return [];
    return [reason === undefined ? withoutKeys(check, "waitingFor") : { ...check, waitingFor: reason }];
  });
  return changed.length === 0 ? file : { checks: { ...file.checks, ...Object.fromEntries(changed.map((check) => [check.id, check])) } };
}

/**
 * Why no run holds `check` at `now`: no place is free for it (`run`: it is ready for one), or `isInstalled` says its change is not installed (`release`). Undefined for a check a run holds, one that is no open `agent` check, and one that waits on what its
 * own fields say: a capability no runner has, or a window that has not ended. A delay is counted from the installed release (`window.ts`), so a change not installed yet is the reason even
 * for a check that has one.
 * @param check the check to read
 * @param isInstalled says whether a check's change is installed on this host
 * @param now the current time, in milliseconds
 */
function whyNoRun(check: CheckRecord, isInstalled: InstalledTest, now: number): CheckRecord["waitingFor"] {
  if (!isWantingARun(check)) return undefined;
  if (!isInstalled(check)) return "release";
  return isAwaitingWindow(check, now) ? undefined : "run";
}

/** Whether `check` is an open `agent` check that no run holds, that waits on no capability, and that the board is not about to take on itself (HEY-42).
 * @param check the check to read
 */
const isWantingARun = (check: CheckRecord): boolean => check.state === "open" && check.runner === "agent" && (check.verifier?.run ?? null) === null && !isWaitingOnCapability(check) && !isToBeAdopted(check);

/**
 * Queue the runs of `ready` on `context`, the one with the check listed longest ago first, while a place is free. Runs as old as each other keep the order they are given in, which is their checks' order.
 * @param context the pool's context
 * @param ready the runs to queue, each with the listing time of its oldest check
 */
function queueOldestFirst(context: PoolContext, ready: readonly ReadyRun[]): void {
  const oldestFirst = [...ready].toSorted((a, b) => a.listedAt - b.listedAt);
  for (const run of oldestFirst) {
    if (unfinishedCheckRuns(context).length >= MAX_BOARD_CHECK_RUNS) return;
    run.queue();
  }
}

/**
 * A verifier run for each check of the file at `path` that is ready for one: by `isInstalled` and the clock of `context`, {@link whyNoRun} says it waits only for a place.
 * @param context the pool's context
 * @param path the path of the checks file
 * @param isInstalled says whether a check's change is installed on this host
 */
function verifierRuns(context: PoolContext, path: string, isInstalled: InstalledTest): ReadyRun[] {
  const ready = Object.values(loadChecks(path).checks).filter((check) => whyNoRun(check, isInstalled, context.now()) === "run");
  return ready.map((check) => ({ listedAt: check.listedAt, queue: () => {
    const id = freshId(context, "c");
    if (canQueueRun(context, { id, request: verifierRequest(check), mode: "verify", checks: [check.id] })) changeChecks(path, (file) => withVerifier(file, check.id, { run: id, tries: (check.verifier?.tries ?? 0) + 1 }));
  } }));
}

/**
 * Queue one check run, or log why not. Returns whether it was queued.
 * @param context the pool's context
 * @param run the run to queue: its id, request, mode and checks
 */
function canQueueRun(context: PoolContext, run: Pick<WriterRun, "id" | "request" | "mode" | "checks">): boolean {
  try {
    update(context, (queue) => queueWriter(queue, { ...run, placement: "auto", form: {}, model: VERIFIER_MODEL, effort: VERIFIER_EFFORT }, context.now()));
    return true;
  } catch (error) {
    log(`the After-merge check run ${run.id} could not be queued: ${messageOf(error)}`);
    return false;
  }
}

/**
 * Give an agent each check of the file at `path` whose migration passes are spent: it queues no run on `context`, so it waits for no place.
 * @param context the pool's context
 * @param path the path of the checks file
 */
function handOverSpentMigrations(context: PoolContext, path: string): void {
  const spent = idleUnmigrated(context, path).filter(isMigrationSpent).map(({ id }) => id);
  if (spent.length > 0) changeChecks(path, (file) => giveToAgent(file, spent, context.now()));
}

/**
 * The checks of the file at `path` still on the retired runner that no migration pass of `context` holds, oldest first.
 * @param context the pool's context
 * @param path the path of the checks file
 */
function idleUnmigrated(context: PoolContext, path: string): CheckRecord[] {
  const inFlight = new Set(unfinishedCheckRuns(context).filter((run) => run.mode === "migrate").flatMap((run) => run.checks ?? []));
  return unmigratedChecks(loadChecks(path)).filter((check) => !inFlight.has(check.id));
}

/**
 * Whether {@link MAX_RUN_TRIES} migration passes have been queued for `check`.
 * @param check the check to read
 */
const isMigrationSpent = (check: CheckRecord): boolean => (check.migrating?.tries ?? 0) >= MAX_RUN_TRIES;

/**
 * A migration pass of `context` for each {@link MIGRATION_BATCH} of the checks of the file at `path` still on the retired runner, which re-reads them.
 * @param context the pool's context
 * @param path the path of the checks file
 */
function migrationRuns(context: PoolContext, path: string): ReadyRun[] {
  const waiting = idleUnmigrated(context, path).filter((check) => !isMigrationSpent(check));
  const batches = Array.from({ length: Math.ceil(waiting.length / MIGRATION_BATCH) }, (_, n) => waiting.slice(n * MIGRATION_BATCH, (n + 1) * MIGRATION_BATCH));
  return batches.map((batch) => ({ listedAt: batch[0].listedAt, queue: () => queueMigrationPass(context, path, batch.map(({ id }) => id)) }));
}

/**
 * Queue one migration pass on `context` over the checks `batch`, and count it on each in the file at `path`.
 * @param context the pool's context
 * @param path the path of the checks file
 * @param batch the ids of the checks the pass re-reads
 */
function queueMigrationPass(context: PoolContext, path: string, batch: string[]): void {
  if (canQueueRun(context, { id: freshId(context, "c"), request: migrationRequest(batch), mode: "migrate", checks: batch })) changeChecks(path, (file) => withMigrationTry(file, batch));
}

/**
 * The `file` with one more migration pass counted on each check of `batch` it still holds. PURE.
 * @param file the checks file
 * @param batch the ids of the checks the pass re-reads
 */
function withMigrationTry(file: ChecksFile, batch: readonly string[]): ChecksFile {
  const tried = batch.flatMap((id) => (file.checks[id] === undefined ? [] : [file.checks[id]]))
    .map((check) => [check.id, { ...check, migrating: { tries: (check.migrating?.tries ?? 0) + 1 } }]);
  return { checks: { ...file.checks, ...Object.fromEntries(tried) } };
}
