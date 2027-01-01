// @ts-check
/**
 * module: the board stops a check that runs far too long, reruns it once, and asks the pull request's worker when it runs too long again (HEY-278) -- it makes the reads, cancels and reruns the pure `overrun-step.ts` names
 *
 * #2572's `ui` ran for 28 minutes where it usually takes 4, and nothing noticed. GitHub reruns only a run that has completed, so the board cancels the run first, waits until the workflow is quiet at the head, and reruns it. A run that concluded `cancelled` is rerun whole (`rerunFailedChecks`, HEY-680), the jobs that had passed included.
 */
import type { CheckProgress, PullFeedback, RunningCheck } from "../../plugins/contracts/code-host.ts";
import type { OverlongCheck, Overrun } from "../board-view/check-rerun-record.types.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import { repositoryOfPull } from "../main-red/fix-request.ts";
import { holdEndOf } from "../merge-holds/ends.ts";
import { boardHoldOn } from "../merge-holds/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { isHeadBusy } from "../pool-checks/pool-cancelled-gate.ts";
import { MAX_REFUSALS } from "../pr-state-machine/cancelled-run-transitions.ts";
import { keepCheckHeads } from "../queue/queue-transitions.ts";
import type { AskRefusal, BoardHold, OverrunAnswer, WatchedPull } from "./answer-overrun.types.ts";
import { longestDuration } from "./longest-duration.ts";
import { endedByItself, isAmongFailures, isLate, isOverlong, isQuiet, isRerunGoing, isUnsettled, overrunFound, overrunHead, resumedFrom, roundOn, STOP_WAIT_MS, stopStep, unpassedAddresses, wasCancelled, withOverrun } from "./overrun-step.ts";
import type { OverrunHead, StopStep } from "./overrun-step.types.ts";
import { cancelledRerunRound, overrunRound, refusedNote, refusedRerunRound, reranNote, stoppedNote, unstoppableNote } from "./overrun-words.ts";

/** Whether the board is still stopping the checks of `held`. PURE. */
const isStopping = (held: OverrunHead): boolean => held.step === "rerun" && held.rerun.overrun.stage === "stopping" && held.rerun.passed !== true;

/**
 * What the board does about a check of the pull request `watched` that runs too long, before its red checks are answered: `known` is the record it holds. Time under the board's own hold is not running time (HEY-585). A host that does not say what is running, how long a check has taken before, or cannot stop a run is left alone.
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
  if (await doesShowTheAttemptBefore(watched, held)) return { lines: [], answer: held };
  if (wasCancelled(overrun, read)) return { lines: cancelledRerunRound(url, overrun.checks), answer: roundOn(held, read.failedAt ?? watched.ctx.now()) };
  return { known: resumedFrom(held, read) };
}

/** The record of the checks that have now run too long on the head of `watched`, whose record is `known`, or null when none has, or the host could not stop one. */
async function findOverrun(watched: WatchedPull, known: CheckHead | undefined): Promise<OverrunHead | null> {
  const { ctx, read } = watched;
  if (read.head === null || ctx.codeHost.cancelRuns === undefined) return null;
  const late = (read.running ?? []).filter((check) => isLate(ranSince(check, undefined, ctx.now())));
  if (late.length === 0) return null;
  const hold = await boardHoldOf(watched);
  if (hold.held) return null;
  const overdue: OverlongCheck[] = [];
  for (const check of late) overdue.push(...(await overlongOf(watched, check, hold.endedAt)));
  return overdue.length === 0 ? null : unlessHeldSince(watched, overrunFound(known, { head: read.head, overdue, now: ctx.now() }));
}

/** `found` of the pull request `watched`, or null when the board has come to hold it while the code host was read. */
async function unlessHeldSince(watched: WatchedPull, found: OverrunHead): Promise<OverrunHead | null> {
  return await isStillDue(watched, found.rerun.overrun) ? found : null;
}

/**
 * Whether the board holds the pull request `watched` now, by its own records, read from `ctx`, `entry` and `url`: the holds, or the queue record of three removals, also one of an older head, since the label stays on until it is released. A record of holds that cannot be read counts as held, so nothing is
 * stopped on a guess.
 */
async function boardHoldOf({ ctx, entry, url }: WatchedPull): Promise<BoardHold> {
  const { stateDir } = ctx.settings;
  const card = entry.queueHeads?.[url];
  if (boardHoldOn(stateDir, url) !== false || (card?.holding?.before ?? card)?.step === "held") return { held: true };
  return { held: false, endedAt: await holdEndOf(stateDir, url) };
}

/** How long `check` has run at `now`: from its start, or from the end of the board's hold at `endedAt` when that is later. PURE. */
const ranSince = (check: Pick<RunningCheck, "startedAt">, endedAt: number | undefined, now: number): number => now - Math.max(check.startedAt, endedAt ?? check.startedAt);

/** `check` of the pull request `watched`, whose last hold ended at `endedAt`, with what it was judged by, when it has run too long and shows no progress, in a list of its own, else an empty list. */
async function overlongOf(watched: WatchedPull, check: RunningCheck, endedAt: number | undefined): Promise<OverlongCheck[]> {
  const { ctx } = watched;
  const repository = repositoryOfPull(watched.url);
  const { name, detailsUrl, startedAt } = check;
  const ranMs = ranSince(check, endedAt, ctx.now());
  if (detailsUrl === null || repository === null || !isLate(ranMs)) return [];
  const longestMs = await longestDuration(ctx, { repository, name, detailsUrl }, (longest) => isOverlong(ranMs, longest));
  if (longestMs === null || !isOverlong(ranMs, longestMs)) return [];
  const isAfterHold = endedAt !== undefined && endedAt > startedAt;
  return unlessProgressing(ctx, { name, ranMs, longestMs, detailsUrl, ...(isAfterHold && { afterHold: true as const }) });
}

/**
 * The overlong check `found`, with what its steps said, in a list of its own, or an empty list when they show progress.
 * @param context the pool context whose code host and clock are read
 */
async function unlessProgressing(context: PoolContext, found: OverlongCheck): Promise<OverlongCheck[]> {
  const progress = await progressOf(context, found.detailsUrl);
  const now = context.now();
  if (!isQuiet(progress, now)) return [];
  if (progress === null) return [found];
  const { finishedAt, step } = progress;
  return [{ ...found, quietMs: finishedAt === null ? found.ranMs : Math.min(now - finishedAt, found.ranMs), ...(step !== null && { step }) }];
}

/**
 * How far the check at `detailsUrl` has got as the code host of `context` says, or null when it cannot: a read that fails must not keep a hung job alive.
 * @param context the pool context whose code host is asked
 */
async function progressOf(context: PoolContext, detailsUrl: string): Promise<CheckProgress | null> {
  try {
    return await context.codeHost.readCheckProgress?.(detailsUrl) ?? null;
  } catch {
    return null;
  }
}

/** Whether what the head of `watched` shows after the rerun of `held` is still the attempt before it: the rerun is going, or its workflow has not completed and the head shows the cancelled check, or a failure older than the rerun. */
async function doesShowTheAttemptBefore(watched: WatchedPull, held: OverrunHead): Promise<boolean> {
  const { ctx, read } = watched;
  const { overrun, at } = held.rerun;
  if (isRerunGoing(overrun, read.running ?? [])) return true;
  const isOldFailure = read.failing.length > 0 && read.failedAt !== null && read.failedAt <= at;
  return (isOldFailure || wasCancelled(overrun, read)) && isHeadBusy(ctx, addressesOf(held), held.head);
}

/** The addresses of the jobs of `held` that ran too long. PURE. */
const addressesOf = (held: OverrunHead): string[] => held.rerun.overrun.checks.map(({ detailsUrl }) => detailsUrl);

/** One watch, `watched`, of the checks of `held`, which the board is stopping. */
async function stopping(watched: WatchedPull, held: OverrunHead): Promise<OverrunAnswer> {
  const { ctx, read } = watched;
  const seen = { read, now: ctx.now() };
  const step = stopStep(held.rerun.overrun, { ...seen, busy: "unread" });
  if (step !== "ask-busy") return act(watched, held, step);
  const busy = await isHeadBusy(ctx, addressesOf(held), held.head);
  return act(watched, held, stopStep(held.rerun.overrun, { ...seen, busy }));
}

/** Does what `step` names about the checks of `held` on the pull request `watched`. "passed" by the rerun of an overlong check is a flake, which the red-check rules record; a first attempt that failed by itself has had no rerun, so those rules answer it afresh. */
async function act(watched: WatchedPull, held: OverrunHead, step: StopStep): Promise<OverrunAnswer> {
  const { overrun } = held.rerun;
  switch (step) {
    case "cancel": { return await isStillDue(watched, overrun) ? cancel(watched, held) : { lines: [], answer: held }; }
    case "stuck": { return noted(watched, held, withOverrun(held, {}, unstoppableNote(held.head, overrun, `it still runs ${STOP_WAIT_MS / 60_000} min after the code host took the cancel`))); }
    case "passed": { return isPassOfRerun(held, watched.read) ? { known: resumedFrom(held, watched.read) } : { lines: [], answer: endedByItself(held) }; }
    case "failed": { return { known: overrun.final === true ? resumedFrom(held, watched.read) : overrun.hold }; }
    case "rerun": { return rerunOnce(watched, held); }
    case "round": { return { lines: overrunRound(watched.url, overrun, await logsOf(watched.ctx, held)), answer: roundOn(held, watched.read.failedAt ?? watched.ctx.now()) }; }
    default: { return { lines: [], answer: held }; }
  }
}

/** Whether a stop the code host has not taken may be asked of the checks of `overrun` on `watched`: the board holds it not, and each still running is too long counted from the end of its last hold. */
async function isStillDue(watched: WatchedPull, overrun: Overrun): Promise<boolean> {
  const hold = await boardHoldOf(watched);
  if (hold.held) return false;
  const { endedAt } = hold;
  if (endedAt === undefined) return true;
  const running = watched.read.running ?? [];
  return overrun.checks.every(({ detailsUrl, longestMs, usualMs }) => {
    const run = running.find((each) => each.detailsUrl === detailsUrl);
    return run === undefined || isOverlong(ranSince(run, endedAt, watched.ctx.now()), longestMs ?? usualMs ?? 0);
  });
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

/** Reruns the runs of `held` on the pull request `watched`, once, or asks the worker when the code host refuses. */
async function rerunOnce(watched: WatchedPull, held: OverrunHead): Promise<OverrunAnswer> {
  const { ctx, url, read } = watched;
  const { overrun } = held.rerun;
  const why = await refusalOf(() => ctx.codeHost.rerunFailedChecks(unpassedAddresses(overrun, read)));
  const reran = withOverrun(held, { stage: "reran" }, reranNote(held.head, overrun.checks));
  if (why === null) return noted(watched, held, { ...reran, rerun: { ...reran.rerun, at: ctx.now() } });
  return { lines: refusedRerunRound(url, overrun.checks, why), answer: roundOn(reran, read.failedAt ?? ctx.now()) };
}

/** The answer for `watched` that is the record `next`, whose note the board's log says when `before` had another. */
function noted(watched: WatchedPull, before: OverrunHead, next: OverrunHead): OverrunAnswer {
  if (next.note !== before.note) log(`${watched.entry.ticket.key}: ${next.note}`);
  return { lines: [], answer: next };
}

/** Why the code host refused `ask`, or null when it did it. A host that throws refused. */
async function refusalOf(ask: AskRefusal): Promise<string | null> {
  try {
    return await ask();
  } catch (error) {
    return messageOf(error);
  }
}

/**
 * The log of each stopped job of `held` as the code host of `ctx` gives it, null for one that could not be read.
 * @param context the pool context whose code host is read
 */
async function logsOf(context: PoolContext, held: OverrunHead): Promise<(string | null)[]> {
  const logs: (string | null)[] = [];
  for (const address of addressesOf(held)) {
    try {
      logs.push(await context.codeHost.readCheckLog(address));
    } catch {
      logs.push(null);
    }
  }
  return logs;
}
