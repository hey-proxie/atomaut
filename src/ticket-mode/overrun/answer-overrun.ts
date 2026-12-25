// @ts-check
/**
 * module: the board stops a check that runs far too long, reruns it once, and asks the pull request's worker when it runs too long again (HEY-278) -- it makes the reads, cancels and reruns the pure `overrun-step.ts` names
 *
 * #2572's `ui` ran for 28 minutes where it usually takes 4, and nothing noticed. GitHub reruns only a run that has completed, so the board cancels the run first, waits until the workflow is quiet at the head, and reruns its failed and cancelled jobs. The jobs that passed are not run again.
 */
import type { PullFeedback, RunningCheck } from "../../plugins/contracts/code-host.ts";
import type { OverlongCheck } from "../board-view/check-rerun-record.types.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import { repositoryOfPull } from "../main-red/fix-request.ts";
import { headIsBusy } from "../pool-checks/pool-cancelled-gate.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { MAX_REFUSALS } from "../pr-state-machine/pr-state-machine.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { keepCheckHeads } from "../queue/queue-transitions.ts";
import { endedByItself, isAmongFailures, isLate, isOverlong, isRerunGoing, isUnsettled, overrunFound, overrunHead, resumedFrom, roundOn, STOP_WAIT_MS, stopStep, unpassedAddresses, wasCancelled, withOverrun, type OverrunHead, type StopStep } from "./overrun-step.ts";
import { cancelledRerunRound, overrunRound, refusedNote, refusedRerunRound, reranNote, stoppedNote, unstoppableNote } from "./overrun-words.ts";
import { usualDuration } from "./usual-duration.ts";

/** The pull request a check runs too long on, with the run that holds it and what the board read; `hinted` when a hint and not the timer had it read. */
export type WatchedPull = Readonly<{ ctx: PoolContext; entry: Entry; url: string; read: PullFeedback; hinted?: boolean }>;

/** Whether the board is still stopping the checks of `held`. PURE. */
const isStopping = (held: OverrunHead): boolean => held.step === "rerun" && held.rerun.overrun.stage === "stopping" && held.rerun.passed !== true;

/** What the board did: the record for the head and the lines of the round it starts, if any; or `known`, the record the red-check rules go on from. */
export type OverrunAnswer = Readonly<{ lines: string[]; answer: CheckHead }> | Readonly<{ known: CheckHead | undefined }>;

/**
 * What the board does about a check of the pull request `watched` that runs too long, before its red checks are answered: `known` is the record it holds. A host that does not say what is running, how long a check usually takes, or cannot stop a run is left alone.
 */
export async function answerOverrun(watched: WatchedPull, known: CheckHead | undefined): Promise<OverrunAnswer> {
  const held = overrunHead(known, watched.read.head);
  if (held !== undefined && isStopping(held)) return stopping(watched, held);
  const found = await findOverrun(watched, known);
  if (found !== null) return cancel(watched, found);
  return held !== undefined && isAfterRerun(held) ? afterRerun(watched, held) : { known };
}

/** Whether the rerun of `held` is what the head waits on, or was: also under a hold, while the rerun may still pass. PURE. */
const isAfterRerun = (held: OverrunHead): boolean => held.step === "rerun" || (held.step === "not-ours" && isUnsettled(held));

/** One watch, `watched`, of a head whose overlong check was rerun, or ended by itself, as `held` records: the attempt before may still be what it shows, and a rerun that was cancelled goes to the worker; else the red-check rules go on. */
async function afterRerun(watched: WatchedPull, held: OverrunHead): Promise<OverrunAnswer> {
  const { read, url } = watched;
  const { passed, overrun } = held.rerun;
  if (passed === true) return { known: resumedFrom(held, read) };
  if (await showsTheAttemptBefore(watched, held)) return { lines: [], answer: held };
  if (wasCancelled(overrun, read)) return { lines: cancelledRerunRound(url, overrun.checks), answer: roundOn(held) };
  return { known: resumedFrom(held, read) };
}

/** The record of the checks that have now run too long on the head of `watched`, whose record is `known`, or null when none has, or the host could not stop one. */
async function findOverrun(watched: WatchedPull, known: CheckHead | undefined): Promise<OverrunHead | null> {
  const { ctx, read } = watched;
  if (read.head === null || ctx.codeHost.cancelRuns === undefined) return null;
  const overdue: OverlongCheck[] = [];
  for (const check of read.running ?? []) overdue.push(...(await overlongOf(watched, check)));
  return overdue.length === 0 ? null : overrunFound(known, { head: read.head, overdue, now: ctx.now() });
}

/** `check` of the pull request `watched` with how long it ran and usually takes when that is too long, in a list of its own, else an empty list. */
async function overlongOf(watched: WatchedPull, check: RunningCheck): Promise<OverlongCheck[]> {
  const { ctx } = watched;
  const repository = repositoryOfPull(watched.url);
  const { name, detailsUrl, startedAt } = check;
  const ranMs = ctx.now() - startedAt;
  if (!isLate(ranMs) || detailsUrl === null || repository === null) return [];
  const usualMs = await usualDuration(ctx, { repository, name, detailsUrl }, (usual) => isOverlong(ranMs, usual));
  return usualMs !== null && isOverlong(ranMs, usualMs) ? [{ name, ranMs, usualMs, detailsUrl }] : [];
}

/** Whether what the head of `watched` shows after the rerun of `held` is still the attempt before it: the rerun is going, or its workflow has not completed and the head shows the cancelled check, or a failure older than the rerun. */
async function showsTheAttemptBefore(watched: WatchedPull, held: OverrunHead): Promise<boolean> {
  const { ctx, read } = watched;
  const { overrun, at } = held.rerun;
  if (isRerunGoing(overrun, read.running ?? [])) return true;
  const isOldFailure = read.failing.length > 0 && read.failedAt !== null && read.failedAt <= at;
  return (isOldFailure || wasCancelled(overrun, read)) && headIsBusy(ctx, addressesOf(held), held.head);
}

/** The addresses of the jobs of `held` that ran too long. PURE. */
const addressesOf = (held: OverrunHead): string[] => held.rerun.overrun.checks.map(({ detailsUrl }) => detailsUrl);

/** One watch, `watched`, of the checks of `held`, which the board is stopping. */
async function stopping(watched: WatchedPull, held: OverrunHead): Promise<OverrunAnswer> {
  const { ctx, read } = watched;
  const seen = { read, now: ctx.now() };
  const step = stopStep(held.rerun.overrun, { ...seen, busy: "unread" });
  if (step !== "ask-busy") return act(watched, held, step);
  return act(watched, held, stopStep(held.rerun.overrun, { ...seen, busy: await headIsBusy(ctx, addressesOf(held), held.head) }));
}

/** Does what `step` names about the checks of `held` on the pull request `watched`. "passed" by the rerun of an overlong check is a flake, which the red-check rules record; a first attempt that failed by itself has had no rerun, so those rules answer it afresh. */
async function act(watched: WatchedPull, held: OverrunHead, step: StopStep): Promise<OverrunAnswer> {
  const { overrun } = held.rerun;
  switch (step) {
    case "cancel": return cancel(watched, held);
    case "stuck": return noted(watched, held, withOverrun(held, {}, unstoppableNote(held.head, overrun, `it still runs ${STOP_WAIT_MS / 60_000} min after the code host took the cancel`)));
    case "passed": return isPassOfRerun(held, watched.read) ? { known: resumedFrom(held, watched.read) } : { lines: [], answer: endedByItself(held) };
    case "failed": return { known: overrun.final === true ? resumedFrom(held, watched.read) : overrun.hold };
    case "rerun": return rerunOnce(watched, held);
    case "round": return { lines: overrunRound(watched.url, overrun, await logsOf(watched.ctx, held)), answer: roundOn(held) };
    default: return { lines: [], answer: held };
  }
}

/** Whether what is `read` is the pass of the rerun `held` waits for, and not the end of a check that had none, or that failed and holds nothing up. PURE. */
const isPassOfRerun = (held: OverrunHead, read: PullFeedback): boolean =>
  held.rerun.overrun.final === true && held.rerun.candidates.length > 0 && !isAmongFailures(held.rerun.overrun, read);

/** Asks the code host to stop the runs of `found` on the pull request `watched`. The record is written first, so a board that restarts in between knows it was stopping them. A check that has ended meanwhile is not asked for. A cancel the host refused is asked again by the timed watch alone, not a `hinted` one: the refusals it takes are counted by watch (HEY-287). */
async function cancel(watched: WatchedPull, found: OverrunHead): Promise<OverrunAnswer> {
  const { ctx, read, hinted } = watched;
  if (hinted === true && (found.rerun.overrun.refused ?? 0) > 0) return { lines: [], answer: found };
  writeRecord(watched, found);
  const addresses = addressesOf(found).filter((address) => (read.running ?? []).some(({ detailsUrl }) => detailsUrl === address));
  const why = await refusalOf(async () => ctx.codeHost.cancelRuns === undefined ? "the code host cannot stop a run" : ctx.codeHost.cancelRuns(addresses));
  const next = afterCancel(found, why, ctx.now());
  writeRecord(watched, next);
  return noted(watched, found, next);
}

/** The record `found` once the code host answered the cancel at `now`: `why` it refused, or null when it took it. PURE. */
function afterCancel(found: OverrunHead, why: string | null, now: number): OverrunHead {
  const { overrun } = found.rerun;
  if (why === null) return withOverrun(found, { stoppedAt: now }, stoppedNote(found.head, overrun));
  const refused = (overrun.refused ?? 0) + 1;
  const note = refused >= MAX_REFUSALS ? unstoppableNote(found.head, overrun, why) : refusedNote(found.head, overrun, why);
  return withOverrun(found, { refused }, note);
}

/** Writes the record `head` of the pull request `watched` now, and not at the end of the pass: the run may be handed a round, or the board stop, before then. */
function writeRecord(watched: WatchedPull, head: OverrunHead): void {
  const { ctx, entry, url } = watched;
  update(ctx, (queue) => keepCheckHeads(queue, entry.ticket.key, { [url]: head }));
}

/** Reruns the failed and cancelled jobs of the runs of `held` on the pull request `watched`, once, or asks the worker when the code host refuses. */
async function rerunOnce(watched: WatchedPull, held: OverrunHead): Promise<OverrunAnswer> {
  const { ctx, url, read } = watched;
  const { overrun } = held.rerun;
  const why = await refusalOf(() => ctx.codeHost.rerunFailedChecks(unpassedAddresses(overrun, read)));
  const reran = withOverrun(held, { stage: "reran" }, reranNote(held.head, overrun.checks));
  if (why === null) return noted(watched, held, { ...reran, rerun: { ...reran.rerun, at: ctx.now() } });
  return { lines: refusedRerunRound(url, overrun.checks, why), answer: roundOn(reran) };
}

/** The answer for `watched` that is the record `next`, whose note the board's log says when `before` had another. */
function noted(watched: WatchedPull, before: OverrunHead, next: OverrunHead): OverrunAnswer {
  if (next.note !== before.note) log(`${watched.entry.ticket.key}: ${next.note}`);
  return { lines: [], answer: next };
}

/** Why the code host refused `ask`, or null when it did it. A host that throws refused. */
async function refusalOf(ask: () => Promise<string | null>): Promise<string | null> {
  try {
    return await ask();
  } catch (err) {
    return messageOf(err);
  }
}

/** The log of each stopped job of `held` as the code host of `ctx` gives it, null for one that could not be read. */
async function logsOf(ctx: PoolContext, held: OverrunHead): Promise<(string | null)[]> {
  const logs: (string | null)[] = [];
  for (const address of addressesOf(held)) logs.push(await ctx.codeHost.readCheckLog(address).catch(() => null));
  return logs;
}
