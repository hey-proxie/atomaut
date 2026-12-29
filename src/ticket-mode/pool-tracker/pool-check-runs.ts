// @ts-check
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { isToBeAdopted } from "../after-merge/adopted.ts";
import { capabilityRequest, missingCapabilities, parkCheck, recordCapabilityRequest, routeParked } from "../after-merge/capability.ts";
import type { CheckRecord, ChecksFile } from "../after-merge/checks.ts";
import { closeCheck, decideFollowUp, followUpText, isUnmigrated } from "../after-merge/checks.ts";
import { evidencePlaces } from "../after-merge/evidence-places.ts";
import { isFollowUpDecided } from "../after-merge/follow-up.ts";
import { checkRunnersOf, isJournalUnread, verdictRunnersOf } from "../after-merge/journal-runners.ts";
import { readAgain } from "../after-merge/read-again.ts";
import { afterMergeRoute } from "../after-merge/route.ts";
import { afterMergeChecksPath, changeChecks, loadChecks } from "../after-merge/store.ts";
import { applyMigration, giveToAgent, isCheckRun, isWaitingOnCapability, MAX_BOARD_CHECK_RUNS, MAX_RUN_TRIES, MIGRATION_BATCH, migrationBriefSections, migrationRequest, unmigratedChecks, VERIFIER_EFFORT, VERIFIER_MODEL, verifierBriefSections, verifierRequest } from "../after-merge/verify.ts";
import type { MigrationEntry, VerifyOutcome } from "../after-merge/verify.types.ts";
import { isAwaitingWindow, reopenClosedTooSoon, scheduleWindows } from "../after-merge/window.ts";
import { openWorkTitles, sendToWork } from "../after-merge/work.ts";
import { hereRunBrief } from "../check-here/brief.ts";
import { PLACES_KEPT_FOR_PEOPLE } from "../dependency-updates/request.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { forgetRun, isWriterAgentRunning, log, messageOf, update, writerPlace } from "../pool/pool-state.ts";
import { underWayStillReported } from "../pool/work-under-way.ts";
import type { WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { MAX_WRITER_RUNS } from "../queue/queue-entries-and-outcomes.ts";
import { isTicketWriter } from "../queue/writer-modes.ts";
import { dismissWriter, queueWriter, writerEnded } from "../queue-store/queue.ts";
import { parseWriterOutcome } from "../run-filing/writer.ts";
import { endWriter } from "./pool-board-runs.ts";
import type { BoardRequest, CapabilityRequest, CloseResult, InstalledTest, OpenVerdict, ReadyRun, Scheduling, VerifyBrief } from "./pool-check-runs.types.ts";

/** Who asked, on a new-ticket request the board makes itself: it waits its turn as an agent's does, and is not taken for a person's. */
const BOARD_ASKS = "board";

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
 * A check run's outcome, read once its agent is idle (A11-302). A verifier run's `passed`, `failed` or `superseded` closes its check, and its `cannot-run-here` parks it (A11-361), its `read-again` sets a new `dueAt` (HEY-220), and its `needs-work` sends it to a follow-up ticket (HEY-470); a migration pass's answers rewrite the checks it was given (`applyMigration`). An outcome the contract
 * refuses, or a run that could not decide (`needs-human`), ends the run failed with that reason: the sweep then tries the check again, or settles it without the run.
 * Its caller does not wait, so it ends with what the register holds: a failure of it is still reported as unhandled.
 * @param context the pool's context
 * @param run the check run that ended
 * @param text the final output of its agent, the outcome it wrote
 */
export function finishCheckRun(context: PoolContext, run: WriterRun, text: string): Promise<void> {
  return underWayStillReported(context, `the end of the check run ${run.id}`, finishCheck(context, run, text));
}

async function finishCheck(context: PoolContext, run: WriterRun, text: string): Promise<void> {
  const finishing = markFinishing(context, run);
  try {
    recordCheckOutcome(context, run, text);
  } catch (error) {
    endWriter(context, run, messageOf(error).split("\n", 1)[0]);
  } finally {
    finishing.delete(run.id);
  }
}

function markFinishing(context: PoolContext, run: WriterRun): Set<string> {
  context.finishing.add(run.id);
  return context.finishing;
}

function recordCheckOutcome(context: PoolContext, run: WriterRun, text: string): void {
  const { now, settings } = context;
  const outcome = parseWriterOutcome(text, run.mode);
  if (typeof outcome === "string") return endWriter(context, run, outcome);
  if (outcome.kind === "needs-human") return endWriter(context, run, `it could not decide: ${outcome.reason}`);
  if (!isWriterAgentRunning(context, run.id)) return;
  if (outcome.kind === "verified") closeVerifiedCheck(context, run, outcome.verdict);
  else if (outcome.kind === "migrated") changeChecks(afterMergeChecksPath(settings.stateDir), (file) => applyMigration(file, answered(run, outcome.entries), now()));
  else return endWriter(context, run, `it wrote ${outcome.kind}, which a check run cannot end on`);
  closeCheckRun(context, run);
  update(context, (queue) => writerEnded(queue, run.id, { ended: { tickets: [] }, now: now() }));
}

function closeVerifiedCheck(context: PoolContext, run: WriterRun, verdict: VerifyOutcome): void {
  const [id] = run.checks ?? [];
  if (id !== undefined) closeVerified(context, id, verdict);
}

/**
 * Close a check run's workspace, and forget its run.
 * @param context the pool's context
 * @param run the check run to close
 */
function closeCheckRun(context: PoolContext, run: WriterRun): void {
  const { name } = writerPlace(context, run);
  if (run.workspace) closeWorkspaceLater(context, run.workspace);
  forgetRun(context, name);
}

/** Close a check a verifier run decided, through the route a person's close uses, so one set of rules governs every close. A refusal (the check was closed meanwhile) is logged and changes nothing. A `cannot-run-here` closes nothing: the check is parked on what it needs. A `read-again` closes nothing either: the check is due again later. A `needs-work` sends the check to a follow-up ticket, and closes it failed only when that work was done once already.
 * @param context the pool's context
 * @param id the check's id in the checks file
 * @param verdict the outcome the verifier run gave
 */
function closeVerified(context: PoolContext, id: string, verdict: VerifyOutcome): void {
  if (isLeftOpen(verdict)) {
    changeChecks(afterMergeChecksPath(context.settings.stateDir), (file) => leftOpen(file, { id, verdict, now: context.now(), runnersFor: (capability) => verdictRunnersOf(context, capability) }));
    return;
  }
  const [status, body] = afterMergeRoute({ stateDir: context.settings.stateDir, now: context.now }, { method: "POST", path: `/api/after-merge/${id.replace("#", "/")}`, body: { result: verdict.kind, evidence: verdict.evidence, by: "agent" } }) ?? [500, "no route"];
  if (status !== 200) log(`the verifier run for ${id} could not close it: ${JSON.stringify(body)}`);
}

/** The verdicts that close no check. */
const OPEN_KINDS: ReadonlySet<string> = new Set(["cannot-run-here", "read-again", "needs-work"]);

const isLeftOpen = (verdict: VerifyOutcome): verdict is OpenVerdict["verdict"] => OPEN_KINDS.has(verdict.kind);

/**
 * The file after a verdict that closes nothing: the check parked on what it needs, due again later, or sent to a follow-up ticket.
 * @param file the checks file
 * @param given the check, the verdict and the time
 * @param given.id the check's id
 * @param given.verdict the outcome the run gave
 * @param given.now the time
 * @param given.runnersFor the runners a check parked on a capability is judged by
 */
function leftOpen(file: ChecksFile, { id, verdict, now, runnersFor }: OpenVerdict): ChecksFile {
  if (verdict.kind === "cannot-run-here") return parkCheck(file, id, { capability: verdict.needs, why: verdict.evidence, now, runners: runnersFor(verdict.needs) });
  if (verdict.kind === "read-again") return readAgain(file, { id, ...verdict }, now);
  return sendToWork(file, id, { title: verdict.ticket, why: verdict.evidence, now });
}

/**
 * The entries of a migration pass that answer a check the pass was given: an entry for any other check is ignored, so a pass cannot rewrite what it was not asked. PURE.
 * @param run the migration pass
 * @param entries the answers the pass wrote
 */
const answered = (run: WriterRun, entries: readonly MigrationEntry[]): MigrationEntry[] => entries.filter(({ id }) => run.checks?.includes(id) === true);


/**
 * The unfinished check runs of the queue.
 * @param context the pool's context
 */
const unfinishedCheckRuns = (context: PoolContext): WriterRun[] => (context.store.get().writers ?? []).filter((run) => isCheckRun(run.mode) && run.mode !== "here" && run.phase !== "finished");

/** The file with the verifier of check `id` recorded as `verifier`: the run queued for it and the tries so far, or no run (`run: null`) once the one it had ended with no result, so another may be given the check. PURE.
 * @param file the checks file
 * @param id the check's id
 * @param verifier the verifier record to set on the check
 */
const withVerifier = (file: ChecksFile, id: string, verifier: CheckRecord["verifier"]): ChecksFile =>
  ({ checks: { ...file.checks, [id]: { ...file.checks[id], verifier } } });

/**
 * The file with the checks closed failed before their window could end opened again, the checks parked on a capability routed to a runner that has it, and each check with a delay due that long after its change is installed. PURE.
 * @param file the checks file
 * @param by whether a check's change is installed, the time, and the runners parked checks are routed to
 */
const scheduled = (file: ChecksFile, by: Scheduling): ChecksFile => scheduleWindows(routeParked(reopenClosedTooSoon(file), by.runners), by.isInstalled, by.now);

/**
 * One pass over the checks the board runs by agents (A11-302). `isInstalled` says whether a check's change is in a release installed on this host: an `agent` check is given to a verifier run only then. A check whose run ended with no result is
 * given to another, and after {@link MAX_RUN_TRIES} runs is closed failed, saying how the last ended, which files a follow-up like any failure. The checks still on the retired session runner are given to a migration pass, and after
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
 * A run id no other run on the board holds: the prefix, the time and the first counter that is free.
 * @param context the pool's context
 * @param prefix the letter the id starts with, which tells the kind of run
 */
export function freshId(context: PoolContext, prefix: string): string {
  const taken = new Set((context.store.get().writers ?? []).map(({ id }) => id));
  for (let counter = 0; ; counter += 1) {
    const id = `${prefix}${context.now().toString(36)}${counter}`;
    if (!taken.has(id)) return id;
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

/**
 * A verifier run that ended with no result: the check is given to another run, and after {@link MAX_RUN_TRIES} runs it is closed failed, saying how the last ended.
 * @param context the pool's context
 * @param path the path of the checks file
 */
function settleEndedVerifiers(context: PoolContext, path: string): void {
  const isLive = (id: string): boolean => unfinishedCheckRuns(context).some((run) => run.id === id);
  const ended = Object.values(loadChecks(path).checks).filter((check) => check.state === "open" && check.runner === "agent" && check.verifier?.run !== undefined && check.verifier.run !== null && !isLive(check.verifier.run));
  for (const check of ended) {
    const tries = (check.verifier?.tries ?? 0) - (isBoardEnded(context, check) ? 1 : 0);
    if (tries < MAX_RUN_TRIES) changeChecks(path, (file) => withVerifier(file, check.id, { run: null, tries }));
    else changeChecks(path, (file) => closeResult({ file: { ...file, checks: { ...file.checks, [check.id]: { ...file.checks[check.id], verifier: { run: check.verifier?.run ?? null, tries } } } }, check, why: endedWith(context, check), now: context.now() }));
  }
}

/**
 * What a verifier run that ended without closing its check is told as: its failure, or that it was gone.
 * @param context the pool's context
 * @param check the check whose verifier run ended
 */
function endedWith(context: PoolContext, check: CheckRecord): string {
  const run = (context.store.get().writers ?? []).find((each) => each.id === check.verifier?.run);
  return run?.failure ?? (run === undefined ? "its run is no longer on the board" : "it wrote no result");
}

/** Whether the verifier run of `check` ended for the board's own reasons, which are no try of the check's: it never got an agent, an update stopped it, or the pool restarted under it.
 * @param context the pool's context
 * @param check the check whose verifier run ended
 */
function isBoardEnded(context: PoolContext, check: CheckRecord): boolean {
  const run = (context.store.get().writers ?? []).find((each) => each.id === check.verifier?.run);
  return run !== undefined && (run.workspace === undefined || /^(stopped for the update|the pool restarted)/.test(run.failure ?? ""));
}

/** How long a finished check run stays on the queue before the sweep dismisses it: its result is on its check, and the board keeps no list of them. */
export const CHECK_RUN_KEPT_MS = 24 * 60 * 60_000;

/**
 * Dismiss the finished check runs kept for {@link CHECK_RUN_KEPT_MS} that no open check still reads its ending from.
 * @param context the pool's context
 */
function dismissOldCheckRuns(context: PoolContext): void {
  const checks = Object.values(loadChecks(afterMergeChecksPath(context.settings.stateDir)).checks);
  const wanted = new Set(checks.flatMap((check) => (check.state === "open" && check.verifier?.run !== undefined && check.verifier.run !== null ? [check.verifier.run] : [])));
  const writers = context.store.get().writers ?? [];
  const old = writers.filter((run) => isCheckRun(run.mode) && run.phase === "finished" && context.now() - (run.finishedAt ?? context.now()) > CHECK_RUN_KEPT_MS && !wanted.has(run.id));
  for (const run of old) update(context, (queue) => dismissWriter(queue, run.id));
}

/**
 * The file with `check` closed failed by the board, with `why` as its evidence. PURE.
 * @param closing the check, and how its run ended
 * @param closing.file the checks file
 * @param closing.check the check to close
 * @param closing.why how its verifier run ended
 * @param closing.now the current time, in milliseconds
 */
function closeResult(closing: CloseResult): ChecksFile {
  const { file, check, why, now } = closing;
  const unanswered: ChecksFile = { checks: { ...file.checks, [check.id]: { ...file.checks[check.id], noResult: true } } };
  const closed = closeCheck(unanswered, check.id, { request: { result: "failed", evidence: `the verifier run ended without a result after ${check.verifier?.tries ?? 0} tries: ${why}`.slice(0, 300), by: "board" }, now });
  return closed.ok ? closed.file : file;
}

/**
 * How many new-ticket requests are unfinished: the places the follow-ups share with the people's requests.
 * @param context the pool's context
 */
const unfinishedTicketRequests = (context: PoolContext): number => (context.store.get().writers ?? []).filter((run) => isTicketWriter(run) && run.phase !== "finished").length;

/**
 * Whether the board may queue a new-ticket request of its own without taking a place kept for people.
 * @param context the pool's context
 */
export const hasFreeTicketPlace = (context: PoolContext): boolean => unfinishedTicketRequests(context) < MAX_WRITER_RUNS - PLACES_KEPT_FOR_PEOPLE;

/**
 * File the follow-up of each failed check of the org's whose follow-up is undecided (A11-302): the board is the runner, so it decides, as a person did on the page. A follow-up is a quick ticket-writer request with the text a person's would have
 * (`followUpText`); the check records the request that was queued. A machine with no `tickets.writer` files none, and says so once; the check stays failed with its follow-up undecided on the ticket's Run detail.
 * @param context the pool's context
 * @param said the keys already reported this sweep, so each is logged once
 */
export function fileFollowUps(context: PoolContext, said: Set<string>): void {
  const path = afterMergeChecksPath(context.settings.stateDir);
  const failed = Object.values(loadChecks(path).checks).filter((check) => check.state === "failed" && !isFollowUpDecided(check) && (check.closedBy === "board" || check.closedBy === "agent"));
  for (const check of failed) {
    if (!hasFreeTicketPlace(context)) return;
    fileFollowUp(context, said, check);
  }
}

function fileFollowUp(context: PoolContext, said: Set<string>, check: CheckRecord): void {
  const { writer } = context.settings;
  if (writer === null) return sayAndMark(said, check.id, `${check.key}: its After-merge check ${check.id} failed, and this machine names no tickets.writer to file its follow-up`);
  const id = freshId(context, "f");
  const failure = queueBoardRequest(context, { id, writer, requestOf: () => followUpText(check) });
  if (failure !== null) return sayAndMark(said, `${check.id}:queue`, `${check.key}: the follow-up of ${check.id} could not be queued, and is tried again at the next refresh: ${failure}`);
  changeChecks(afterMergeChecksPath(context.settings.stateDir), (file) => withFollowUp(file, check.id, id));
}

/**
 * Queue a quick ticket-writer request the board files for itself: why it could not be queued, or null when it was.
 * @param context the pool's context
 * @param request the run to queue
 * @param request.id its id
 * @param request.writer the ticket writer it is queued for
 * @param request.requestOf the request it is queued with, built once the board is updated
 * @param request.queueAfter how the tickets it files are queued; absent, they stay in the backlog
 */
export function queueBoardRequest(context: PoolContext, { id, writer, requestOf, queueAfter }: BoardRequest): string | null {
  const { now } = context;
  try {
    update(context, (queue) => queueWriter(queue, { id, request: requestOf(), mode: "quick", placement: "auto", form: {}, model: writer.model, effort: writer.effort, agent: BOARD_ASKS, ...(queueAfter !== undefined && { queueAfter }) }, now()));
    return null;
  } catch (error) {
    return messageOf(error);
  }
}

function withFollowUp(file: ChecksFile, id: string, writer: string): ChecksFile {
  const decided = decideFollowUp(file, id, writer);
  return decided.ok ? decided.file : file;
}

export function sayAndMark(said: Set<string>, key: string, message: string): void {
  sayOnce(said, key, message);
  said.add(key);
}

function sayOnce(said: Set<string>, key: string, message: string): void {
  if (!said.has(key)) log(message);
}

/**
 * File the one ticket of each capability a check could not run for (A11-361): a verifier run ended `cannot-run-here` naming what this host lacks, and no runner has it. The ticket is a quick ticket-writer request, filed once for the capability
 * however many checks need it; every check parked on it records the request, so the next sweep files nothing more. A machine with no `tickets.writer` files none, and says so once; the checks stay parked.
 * @param context the pool's context
 * @param said the keys already reported this sweep, so each is logged once
 */
export function fileCapabilityRequests(context: PoolContext, said: Set<string>): void {
  const path = afterMergeChecksPath(context.settings.stateDir);
  const missing = [...missingCapabilities(loadChecks(path), checkRunnersOf(context))].filter(([capability]) => !isJournalUnread(context, capability));
  for (const [capability, checks] of missing) {
    if (!hasFreeTicketPlace(context)) return;
    fileCapabilityRequest(context, said, { capability, checks });
  }
}

function fileCapabilityRequest(context: PoolContext, said: Set<string>, { capability, checks }: CapabilityRequest): void {
  const { writer } = context.settings;
  if (writer === null) return sayAndMark(said, capability, `${checks.map(({ id }) => id).join(", ")}: cannot run on this host for want of ${capability}, and this machine names no tickets.writer to file the ticket for it`);
  const id = freshId(context, "f");
  const failure = queueBoardRequest(context, { id, writer, requestOf: () => capabilityRequest(capability, checks) });
  if (failure !== null) return sayAndMark(said, `${capability}:queue`, `the ticket for the missing ${capability} could not be queued, and is tried again at the next refresh: ${failure}`);
  changeChecks(afterMergeChecksPath(context.settings.stateDir), (file) => recordCapabilityRequest(file, capability, id));
}
