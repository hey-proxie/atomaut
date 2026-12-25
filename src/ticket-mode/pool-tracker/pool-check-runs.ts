// @ts-check
import { isToBeAdopted } from "../after-merge/adopted.ts";
import { afterMergeRoute } from "../after-merge/route.ts";
import { closeCheck, decideFollowUp, followUpText, isUnmigrated, type CheckRecord, type ChecksFile } from "../after-merge/checks.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { applyMigration, giveToAgent, isCheckRun, MAX_BOARD_CHECK_RUNS, MAX_RUN_TRIES, migrationBriefSections, migrationRequest, MIGRATION_BATCH, unmigratedChecks, verifierBriefSections, verifierRequest, VERIFIER_EFFORT, VERIFIER_MODEL } from "../after-merge/verify.ts";
import type { MigrationEntry, VerifyOutcome } from "../after-merge/verify.types.ts";
import { afterMergeChecksPath, changeChecks, loadChecks } from "../after-merge/store.ts";
import { capabilityRequest, missingCapabilities, parkCheck, recordCapabilityRequest, routeParked } from "../after-merge/capability.ts";
import { readAgain } from "../after-merge/read-again.ts";
import { isAwaitingWindow, reopenClosedTooSoon, scheduleWindows } from "../after-merge/window.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { forgetRun, log, messageOf, update, isWriterAgentRunning, writerPlace } from "../pool/pool-state.ts";
import { endWriter } from "./pool-board-runs.ts";
import { parseWriterOutcome } from "../run-filing/writer.ts";
import { dismissWriter, queueWriter, writerEnded } from "../queue-store/queue.ts";
import { MAX_WRITER_RUNS, type WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { isTicketWriter } from "../queue/writer-modes.ts";
import { PLACES_KEPT_FOR_PEOPLE } from "../dependency-updates/request.ts";

/** Who asked, on a new-ticket request the board makes itself: it waits its turn as an agent's does, and is not taken for a person's. */
const BOARD_ASKS = "board";

/**
 * The brief of a check run, read from the checks as they stand when it starts. THROWS when the checks it is for are gone or already settled, which fails the run with that reason.
 * @param ctx the pool's context
 * @param run the check run to brief
 * @param dir the directory the run works in
 */
export function checkRunBrief(ctx: PoolContext, run: WriterRun, dir: string): string {
  const file = loadChecks(afterMergeChecksPath(ctx.settings.stateDir));
  const ids = run.checks ?? [];
  if (run.mode === "verify") return verifyRunBrief(file, ids[0], dir);
  const waiting = ids.flatMap((id) => (file.checks[id] !== undefined && isUnmigrated(file.checks[id]) ? [file.checks[id]] : []));
  if (waiting.length === 0) throw new Error("none of this pass's After-merge checks waits for the migration any more");
  return migrationBriefSections(waiting, dir, ctx.now());
}

function verifyRunBrief(file: ChecksFile, id: string, dir: string): string {
  const check = file.checks[id];
  if (check === undefined || check.state !== "open") throw new Error(`the After-merge check ${id} is no longer open`);
  return verifierBriefSections(check, dir);
}

/**
 * A check run's outcome, read once its agent is idle (A11-302). A verifier run's `passed`, `failed` or `superseded` closes its check, and its `cannot-run-here` parks it (A11-361) and its `read-again` sets a new `dueAt` (HEY-220); a migration pass's answers rewrite the checks it was given (`applyMigration`). An outcome the contract
 * refuses, or a run that could not decide (`needs-human`), ends the run failed with that reason: the sweep then tries the check again, or settles it without the run.
 * @param ctx the pool's context
 * @param run the check run that ended
 * @param text the final output of its agent, the outcome it wrote
 */
export async function finishCheckRun(ctx: PoolContext, run: WriterRun, text: string): Promise<void> {
  const finishing = markFinishing(ctx, run);
  try {
    recordCheckOutcome(ctx, run, text);
  } catch (err) {
    endWriter(ctx, run, messageOf(err).split("\n")[0]);
  } finally {
    finishing.delete(run.id);
  }
}

function markFinishing(ctx: PoolContext, run: WriterRun): Set<string> {
  ctx.finishing.add(run.id);
  return ctx.finishing;
}

function recordCheckOutcome(ctx: PoolContext, run: WriterRun, text: string): void {
  const { now, settings } = ctx;
  const outcome = parseWriterOutcome(text, run.mode);
  if (typeof outcome === "string") return endWriter(ctx, run, outcome);
  if (outcome.kind === "needs-human") return endWriter(ctx, run, `it could not decide: ${outcome.reason}`);
  if (!isWriterAgentRunning(ctx, run.id)) return;
  if (outcome.kind === "verified") closeVerifiedCheck(ctx, run, outcome.verdict);
  else if (outcome.kind === "migrated") changeChecks(afterMergeChecksPath(settings.stateDir), (file) => applyMigration(file, answered(run, outcome.entries), now()));
  else return endWriter(ctx, run, `it wrote ${outcome.kind}, which a check run cannot end on`);
  closeCheckRun(ctx, run);
  update(ctx, (queue) => writerEnded(queue, run.id, { ended: { tickets: [] }, now: now() }));
}

function closeVerifiedCheck(ctx: PoolContext, run: WriterRun, verdict: VerifyOutcome): void {
  const [id] = run.checks ?? [];
  if (id !== undefined) closeVerified(ctx, id, verdict);
}

/**
 * Close a check run's workspace, and forget its run.
 * @param ctx the pool's context
 * @param run the check run to close
 */
function closeCheckRun(ctx: PoolContext, run: WriterRun): void {
  const { name } = writerPlace(ctx, run);
  if (run.workspace) closeWorkspaceLater(ctx, run.workspace);
  forgetRun(ctx, name);
}

/** Close a check a verifier run decided, through the route a person's close uses, so one set of rules governs every close. A refusal (the check was closed meanwhile) is logged and changes nothing. A `cannot-run-here` closes nothing: the check is parked on what it needs. A `read-again` closes nothing either: the check is due again later.
 * @param ctx the pool's context
 * @param id the check's id in the checks file
 * @param verdict the outcome the verifier run gave
 */
function closeVerified(ctx: PoolContext, id: string, verdict: VerifyOutcome): void {
  if (verdict.kind === "cannot-run-here") {
    changeChecks(afterMergeChecksPath(ctx.settings.stateDir), (file) => parkCheck(file, id, { capability: verdict.needs, why: verdict.evidence }));
    return;
  }
  if (verdict.kind === "read-again") {
    changeChecks(afterMergeChecksPath(ctx.settings.stateDir), (file) => readAgain(file, { id, ...verdict }, ctx.now()));
    return;
  }
  const [status, body] = afterMergeRoute({ stateDir: ctx.settings.stateDir, now: ctx.now }, { method: "POST", path: `/api/after-merge/${id.replace("#", "/")}`, body: { result: verdict.kind, evidence: verdict.evidence, by: "agent" } }) ?? [500, "no route"];
  if (status !== 200) log(`the verifier run for ${id} could not close it: ${JSON.stringify(body)}`);
}

/**
 * The entries of a migration pass that answer a check the pass was given: an entry for any other check is ignored, so a pass cannot rewrite what it was not asked. PURE.
 * @param run the migration pass
 * @param entries the answers the pass wrote
 */
const answered = (run: WriterRun, entries: readonly MigrationEntry[]): MigrationEntry[] => entries.filter(({ id }) => run.checks?.includes(id) === true);


/**
 * The unfinished check runs of the queue.
 * @param ctx the pool's context
 */
const unfinishedCheckRuns = (ctx: PoolContext): WriterRun[] => (ctx.store.get().writers ?? []).filter((run) => isCheckRun(run.mode) && run.phase !== "finished");

/** The file with the verifier of check `id` recorded as `verifier`: the run queued for it and the tries so far, or no run (`run: null`) once the one it had ended with no result, so another may be given the check. PURE.
 * @param file the checks file
 * @param id the check's id
 * @param verifier the verifier record to set on the check
 */
const withVerifier = (file: ChecksFile, id: string, verifier: CheckRecord["verifier"]): ChecksFile =>
  ({ checks: { ...file.checks, [id]: { ...file.checks[id], verifier } } });

/** Whether a check is parked on a capability and stays so: no runner has it, or one has it and the check has used all its tries (a run there that cannot run it either must not be queued for ever).
 * @param check the check to read
 */
const waitsOnCapability = (check: CheckRecord): boolean => check.needs !== undefined && (check.needs.routedTo === undefined || (check.verifier?.tries ?? 0) >= MAX_RUN_TRIES);

/**
 * The file with the checks closed failed before their window could end opened again, the checks parked on a capability routed to a runner that has it, and each check with a delay due that long after its change is installed. PURE.
 * @param file the checks file
 * @param installed says whether a check's change is installed on this host
 * @param now the current time, in milliseconds
 */
const scheduled = (file: ChecksFile, installed: (check: CheckRecord) => boolean, now: number): ChecksFile => scheduleWindows(routeParked(reopenClosedTooSoon(file)), installed, now);

/**
 * One pass over the checks the board runs by agents (A11-302). `installed` says whether a check's change is in a release installed on this host: an `agent` check is given to a verifier run only then. A check whose run ended with no result is
 * given to another, and after {@link MAX_RUN_TRIES} runs is closed failed, saying how the last ended, which files a follow-up like any failure. The checks still on the retired session runner are given to a migration pass, and after
 * {@link MAX_RUN_TRIES} passes to an agent. At most {@link MAX_BOARD_CHECK_RUNS} check runs are unfinished at once, and a free place goes to the run that carries the check listed longest ago, whichever kind it is (HEY-25). Each
 * open `agent` check no run holds then records why ({@link whyNoRun}).
 *
 * A check about a delay after release is scheduled first (A11-361): it is due that long after its change is installed, and is given to no run before (`window.ts`); a check closed failed before its window could end is opened again and
 * scheduled; a check parked on what this host lacks is routed to a runner that has it.
 * @param ctx the pool's context
 * @param installed says whether a check's change is installed on this host
 */
export function queueCheckRuns(ctx: PoolContext, installed: (check: CheckRecord) => boolean): void {
  const path = afterMergeChecksPath(ctx.settings.stateDir);
  changeChecks(path, (file) => scheduled(file, installed, ctx.now()));
  settleEndedVerifiers(ctx, path);
  handOverSpentMigrations(ctx, path);
  queueOldestFirst(ctx, [...migrationRuns(ctx, path), ...verifierRuns(ctx, path, installed)]);
  changeChecks(path, (file) => withWhyNoRun(file, installed, ctx.now()));
  dismissOldCheckRuns(ctx);
}

/** The `file` with each check's `waitingFor` as {@link whyNoRun} reads it at `now`, by what `installed` says, and none where it gives none. Returns `file` itself when none changes.
 * @param file the checks file
 * @param installed says whether a check's change is installed on this host
 * @param now the current time, in milliseconds
 */
function withWhyNoRun(file: ChecksFile, installed: (check: CheckRecord) => boolean, now: number): ChecksFile {
  const changed = Object.values(file.checks).flatMap((check) => {
    const reason = whyNoRun(check, installed, now);
    if (reason === check.waitingFor) return [];
    return [reason === undefined ? withoutKeys(check, "waitingFor") : { ...check, waitingFor: reason }];
  });
  return changed.length === 0 ? file : { checks: { ...file.checks, ...Object.fromEntries(changed.map((check) => [check.id, check])) } };
}

/**
 * Why no run holds `check` at `now`: no place is free for it (`run`: it is ready for one), or `installed` says its change is not installed (`release`). Undefined for a check a run holds, one that is no open `agent` check, and one that waits on what its
 * own fields say: a capability no runner has, or a window that has not ended. A delay is counted from the installed release (`window.ts`), so a change not installed yet is the reason even
 * for a check that has one.
 * @param check the check to read
 * @param installed says whether a check's change is installed on this host
 * @param now the current time, in milliseconds
 */
function whyNoRun(check: CheckRecord, installed: (check: CheckRecord) => boolean, now: number): CheckRecord["waitingFor"] {
  if (!wantsARun(check)) return undefined;
  if (!installed(check)) return "release";
  return isAwaitingWindow(check, now) ? undefined : "run";
}

/** Whether `check` is an open `agent` check that no run holds, that waits on no capability, and that the board is not about to take on itself (HEY-42).
 * @param check the check to read
 */
const wantsARun = (check: CheckRecord): boolean => check.state === "open" && check.runner === "agent" && (check.verifier?.run ?? null) === null && !waitsOnCapability(check) && !isToBeAdopted(check);

/** A check run ready to be queued: the listing of the oldest check it carries, and what queues it. */
type ReadyRun = Readonly<{ listedAt: number; queue: () => void }>;

/**
 * Queue the runs of `ready` on `ctx`, the one with the check listed longest ago first, while a place is free. Runs as old as each other keep the order they are given in, which is their checks' order.
 * @param ctx the pool's context
 * @param ready the runs to queue, each with the listing time of its oldest check
 */
function queueOldestFirst(ctx: PoolContext, ready: readonly ReadyRun[]): void {
  for (const run of [...ready].sort((a, b) => a.listedAt - b.listedAt)) {
    if (unfinishedCheckRuns(ctx).length >= MAX_BOARD_CHECK_RUNS) return;
    run.queue();
  }
}

/**
 * A verifier run for each check of the file at `path` that is ready for one: by `installed` and the clock of `ctx`, {@link whyNoRun} says it waits only for a place.
 * @param ctx the pool's context
 * @param path the path of the checks file
 * @param installed says whether a check's change is installed on this host
 */
function verifierRuns(ctx: PoolContext, path: string, installed: (check: CheckRecord) => boolean): ReadyRun[] {
  const ready = Object.values(loadChecks(path).checks).filter((check) => whyNoRun(check, installed, ctx.now()) === "run");
  return ready.map((check) => ({ listedAt: check.listedAt, queue: () => {
    const id = freshId(ctx, "c");
    if (queueRun(ctx, { id, request: verifierRequest(check), mode: "verify", checks: [check.id] })) changeChecks(path, (file) => withVerifier(file, check.id, { run: id, tries: (check.verifier?.tries ?? 0) + 1 }));
  } }));
}

/**
 * Queue one check run, or log why not. Returns whether it was queued.
 * @param ctx the pool's context
 * @param run the run to queue: its id, request, mode and checks
 */
function queueRun(ctx: PoolContext, run: Pick<WriterRun, "id" | "request" | "mode" | "checks">): boolean {
  try {
    update(ctx, (queue) => queueWriter(queue, { ...run, placement: "auto", form: {}, model: VERIFIER_MODEL, effort: VERIFIER_EFFORT }, ctx.now()));
    return true;
  } catch (err) {
    log(`the After-merge check run ${run.id} could not be queued: ${messageOf(err)}`);
    return false;
  }
}

/**
 * A run id no other run on the board holds: the prefix, the time and the first counter that is free.
 * @param ctx the pool's context
 * @param prefix the letter the id starts with, which tells the kind of run
 */
function freshId(ctx: PoolContext, prefix: string): string {
  const taken = new Set((ctx.store.get().writers ?? []).map(({ id }) => id));
  for (let counter = 0; ; counter += 1) {
    const id = `${prefix}${ctx.now().toString(36)}${counter}`;
    if (!taken.has(id)) return id;
  }
}

/**
 * Give an agent each check of the file at `path` whose migration passes are spent: it queues no run on `ctx`, so it waits for no place.
 * @param ctx the pool's context
 * @param path the path of the checks file
 */
function handOverSpentMigrations(ctx: PoolContext, path: string): void {
  const spent = idleUnmigrated(ctx, path).filter(migrationSpent).map(({ id }) => id);
  if (spent.length > 0) changeChecks(path, (file) => giveToAgent(file, spent, ctx.now()));
}

/**
 * The checks of the file at `path` still on the retired runner that no migration pass of `ctx` holds, oldest first.
 * @param ctx the pool's context
 * @param path the path of the checks file
 */
function idleUnmigrated(ctx: PoolContext, path: string): CheckRecord[] {
  const inFlight = new Set(unfinishedCheckRuns(ctx).filter((run) => run.mode === "migrate").flatMap((run) => run.checks ?? []));
  return unmigratedChecks(loadChecks(path)).filter((check) => !inFlight.has(check.id));
}

/**
 * Whether {@link MAX_RUN_TRIES} migration passes have been queued for `check`.
 * @param check the check to read
 */
const migrationSpent = (check: CheckRecord): boolean => (check.migrating?.tries ?? 0) >= MAX_RUN_TRIES;

/**
 * A migration pass of `ctx` for each {@link MIGRATION_BATCH} of the checks of the file at `path` still on the retired runner, which re-reads them.
 * @param ctx the pool's context
 * @param path the path of the checks file
 */
function migrationRuns(ctx: PoolContext, path: string): ReadyRun[] {
  const waiting = idleUnmigrated(ctx, path).filter((check) => !migrationSpent(check));
  const batches = Array.from({ length: Math.ceil(waiting.length / MIGRATION_BATCH) }, (_, n) => waiting.slice(n * MIGRATION_BATCH, (n + 1) * MIGRATION_BATCH));
  return batches.map((batch) => ({ listedAt: batch[0].listedAt, queue: () => queueMigrationPass(ctx, path, batch.map(({ id }) => id)) }));
}

/**
 * Queue one migration pass on `ctx` over the checks `batch`, and count it on each in the file at `path`.
 * @param ctx the pool's context
 * @param path the path of the checks file
 * @param batch the ids of the checks the pass re-reads
 */
function queueMigrationPass(ctx: PoolContext, path: string, batch: string[]): void {
  if (queueRun(ctx, { id: freshId(ctx, "c"), request: migrationRequest(batch), mode: "migrate", checks: batch })) changeChecks(path, (file) => withMigrationTry(file, batch));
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
 * @param ctx the pool's context
 * @param path the path of the checks file
 */
function settleEndedVerifiers(ctx: PoolContext, path: string): void {
  const live = (id: string): boolean => unfinishedCheckRuns(ctx).some((run) => run.id === id);
  const ended = Object.values(loadChecks(path).checks).filter((check) => check.state === "open" && check.runner === "agent" && check.verifier?.run !== undefined && check.verifier.run !== null && !live(check.verifier.run));
  for (const check of ended) {
    const tries = (check.verifier?.tries ?? 0) - (boardEnded(ctx, check) ? 1 : 0);
    if (tries < MAX_RUN_TRIES) changeChecks(path, (file) => withVerifier(file, check.id, { run: null, tries }));
    else changeChecks(path, (file) => closeResult({ file: { ...file, checks: { ...file.checks, [check.id]: { ...file.checks[check.id], verifier: { run: check.verifier?.run ?? null, tries } } } }, check, why: endedWith(ctx, check), now: ctx.now() }));
  }
}

/**
 * What a verifier run that ended without closing its check is told as: its failure, or that it was gone.
 * @param ctx the pool's context
 * @param check the check whose verifier run ended
 */
function endedWith(ctx: PoolContext, check: CheckRecord): string {
  const run = (ctx.store.get().writers ?? []).find((each) => each.id === check.verifier?.run);
  return run?.failure ?? (run === undefined ? "its run is no longer on the board" : "it wrote no result");
}

/** Whether the verifier run of `check` ended for the board's own reasons, which are no try of the check's: it never got an agent, an update stopped it, or the pool restarted under it.
 * @param ctx the pool's context
 * @param check the check whose verifier run ended
 */
function boardEnded(ctx: PoolContext, check: CheckRecord): boolean {
  const run = (ctx.store.get().writers ?? []).find((each) => each.id === check.verifier?.run);
  return run !== undefined && (run.workspace === undefined || /^(stopped for the update|the pool restarted)/.test(run.failure ?? ""));
}

/** How long a finished check run stays on the queue before the sweep dismisses it: its result is on its check, and the board keeps no list of them. */
export const CHECK_RUN_KEPT_MS = 24 * 60 * 60_000;

/**
 * Dismiss the finished check runs kept for {@link CHECK_RUN_KEPT_MS} that no open check still reads its ending from.
 * @param ctx the pool's context
 */
function dismissOldCheckRuns(ctx: PoolContext): void {
  const wanted = new Set(Object.values(loadChecks(afterMergeChecksPath(ctx.settings.stateDir)).checks).flatMap((check) => (check.state === "open" && check.verifier?.run !== undefined && check.verifier.run !== null ? [check.verifier.run] : [])));
  const old = (ctx.store.get().writers ?? []).filter((run) => isCheckRun(run.mode) && run.phase === "finished" && ctx.now() - (run.finishedAt ?? ctx.now()) > CHECK_RUN_KEPT_MS && !wanted.has(run.id));
  for (const run of old) update(ctx, (queue) => dismissWriter(queue, run.id));
}

/**
 * The file with `check` closed failed by the board, with `why` as its evidence. PURE.
 * @param args the check, and how its run ended
 * @param args.file the checks file
 * @param args.check the check to close
 * @param args.why how its verifier run ended
 * @param args.now the current time, in milliseconds
 */
function closeResult(args: { file: ChecksFile; check: CheckRecord; why: string; now: number }): ChecksFile {
  const { file, check, why, now } = args;
  const closed = closeCheck(file, check.id, { request: { result: "failed", evidence: `the verifier run ended without a result after ${check.verifier?.tries ?? 0} tries: ${why}`.slice(0, 300), by: "board" }, now });
  return closed.ok ? closed.file : file;
}

/**
 * How many new-ticket requests are unfinished: the places the follow-ups share with the people's requests.
 * @param ctx the pool's context
 */
const unfinishedTicketRequests = (ctx: PoolContext): number => (ctx.store.get().writers ?? []).filter((run) => isTicketWriter(run) && run.phase !== "finished").length;

/**
 * File the follow-up of each failed check of the org's whose follow-up is undecided (A11-302): the board is the runner, so it decides, as a person did on the page. A follow-up is a quick ticket-writer request with the text a person's would have
 * (`followUpText`); the check records the request that was queued. A machine with no `tickets.writer` files none, and says so once; the check stays failed with its follow-up undecided on the ticket's Run detail.
 * @param ctx the pool's context
 * @param said the keys already reported this sweep, so each is logged once
 */
export function fileFollowUps(ctx: PoolContext, said: Set<string>): void {
  const path = afterMergeChecksPath(ctx.settings.stateDir);
  const failed = Object.values(loadChecks(path).checks).filter((check) => check.state === "failed" && check.followUp === undefined && (check.closedBy === "board" || check.closedBy === "agent"));
  for (const check of failed) {
    if (unfinishedTicketRequests(ctx) >= MAX_WRITER_RUNS - PLACES_KEPT_FOR_PEOPLE) return;
    fileFollowUp(ctx, said, check);
  }
}

function fileFollowUp(ctx: PoolContext, said: Set<string>, check: CheckRecord): void {
  if (ctx.settings.writer === null) return sayAndMark(said, check.id, `${check.key}: its After-merge check ${check.id} failed, and this machine names no tickets.writer to file its follow-up`);
  const id = freshId(ctx, "f");
  const failure = queueBoardRequest(ctx, id, () => followUpText(check));
  if (failure !== null) return sayAndMark(said, `${check.id}:queue`, `${check.key}: the follow-up of ${check.id} could not be queued, and is tried again at the next refresh: ${failure}`);
  changeChecks(afterMergeChecksPath(ctx.settings.stateDir), (file) => withFollowUp(file, check.id, id));
}

/**
 * Queue a quick ticket-writer request the board files for itself: why it could not be queued, or null when it was.
 * @param ctx the pool's context
 * @param id the id of the run to queue
 * @param requestOf the request the run is queued with, built once the board is updated
 */
function queueBoardRequest(ctx: PoolContext, id: string, requestOf: () => string): string | null {
  const { settings, now } = ctx;
  try {
    update(ctx, (queue) => queueWriter(queue, { id, request: requestOf(), mode: "quick", placement: "auto", form: {}, model: settings.writer!.model, effort: settings.writer!.effort, agent: BOARD_ASKS }, now()));
    return null;
  } catch (err) {
    return messageOf(err);
  }
}

function withFollowUp(file: ChecksFile, id: string, writer: string): ChecksFile {
  const decided = decideFollowUp(file, id, writer);
  return decided.ok ? decided.file : file;
}

function sayAndMark(said: Set<string>, key: string, message: string): void {
  sayOnce(said, key, message);
  said.add(key);
}

function sayOnce(said: Set<string>, key: string, message: string): void {
  if (!said.has(key)) log(message);
}

/**
 * File the one ticket of each capability a check could not run for (A11-361): a verifier run ended `cannot-run-here` naming what this host lacks, and no runner has it. The ticket is a quick ticket-writer request, filed once for the capability
 * however many checks need it; every check parked on it records the request, so the next sweep files nothing more. A machine with no `tickets.writer` files none, and says so once; the checks stay parked.
 * @param ctx the pool's context
 * @param said the keys already reported this sweep, so each is logged once
 */
export function fileCapabilityRequests(ctx: PoolContext, said: Set<string>): void {
  const path = afterMergeChecksPath(ctx.settings.stateDir);
  for (const [capability, checks] of missingCapabilities(loadChecks(path))) {
    if (unfinishedTicketRequests(ctx) >= MAX_WRITER_RUNS - PLACES_KEPT_FOR_PEOPLE) return;
    fileCapabilityRequest(ctx, said, { capability, checks });
  }
}

function fileCapabilityRequest(ctx: PoolContext, said: Set<string>, { capability, checks }: { capability: string; checks: CheckRecord[] }): void {
  if (ctx.settings.writer === null) return sayAndMark(said, capability, `${checks.map(({ id }) => id).join(", ")}: cannot run on this host for want of ${capability}, and this machine names no tickets.writer to file the ticket for it`);
  const id = freshId(ctx, "f");
  const failure = queueBoardRequest(ctx, id, () => capabilityRequest(capability, checks));
  if (failure !== null) return sayAndMark(said, `${capability}:queue`, `the ticket for the missing ${capability} could not be queued, and is tried again at the next refresh: ${failure}`);
  changeChecks(afterMergeChecksPath(ctx.settings.stateDir), (file) => recordCapabilityRequest(file, capability, id));
}
