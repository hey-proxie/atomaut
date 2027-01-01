// @ts-check
import { availableParallelism, loadavg } from "node:os";

import { startsAfterLoginCheck } from "../claude-account/claude-login-hold.ts";
import { markApprovedRounds } from "../decision-rounds/approved-rounds.ts";
import { fitGate, forgetBoardWaits, recordFitWaits } from "../host-pressure/pool-fit.ts";
import { lostLine } from "../outside-calls/outage-lines.ts";
import { closesSettled, hasClosesOut } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, updateEach } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { leaveBatch } from "../queue/queue-entries-and-outcomes.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import { isAwaitingPushAnswer } from "../repo-holds/push-access.ts";
import { nothingToOffer, startDueShortRuns, startWaitingRuns, withStarting } from "../short-run-turn/start.ts";
import type { Starters } from "../short-run-turn/start.types.ts";
import { shortRunTurns } from "../short-run-turn/turn.ts";
import { isDraining, isRebootHeld } from "./pool-drain.ts";
import { heldRuns, noteFillCompleted, noteFillHeld, noteFillHolding } from "./pool-figures.ts";
import { followOverlaps, recordStacks } from "./pool-overlap.ts";
import { settleSessions } from "./pool-sessions.ts";
import type { ChosenRuns, ChosenRunsArguments, OpeningState, PassBoard, PassHold, RunOpening } from "./pool-start.types.ts";
import { deliberateHold, DRAINING, fitHold, holdForDrain, holdForStop, isShutToStarts, PREFLIGHT_FAILING, preflightHold, REBOOTING, saidWhyIdle, unlessRebootHeld, whyNothingStarts } from "./start-holds.ts";
import { startBatch, startOne, startTalkBatch } from "./ticket-run-starts.ts";
import { startPublish, startWriter } from "./writer-and-publish-starts.ts";
export { ensureSession, isPaneShellNotReady } from "./agent-pane-start.ts";
export { isHeadsToRead, readBlockers, readHeads } from "./blocker-and-plan-reads.ts";
export { readPaths } from "./blocker-and-plan-reads/plan-paths.ts";
export { didAnswerStartDialog, isStartDialog, settleStart } from "./start-dialogs.ts";
export { deliberateHold, PREFLIGHT_FAILING, whyNothingStarts } from "./start-holds.ts";
export { talkTo } from "./ticket-run-starts.ts";
export { start } from "./ticket-run-starts/open-run.ts";
export { takeTicket, undoEarlyCompletion } from "./tracker-start-writes.ts";


/** How the short runs open (HEY-284): the publish, writer and preflight starts of `pool-start/`. */
const STARTERS: Starters = { publish: (context) => unlessRebootHeld(context, () => startPublish(context)), writer: (context, run) => unlessRebootHeld(context, () => startWriter(context, run)), preflight: (context) => preflightHold(context) };

/**
 * Start what there is room for in the pool `context`, from what the board knows now (A11-364). It awaits no read of the tracker, the code host or a remote: those are made beside the pass (`pool-start-reads.ts`), and what they last recorded
 * is what a start is decided on. A run whose blockers or plan have never been read, or whose blockers are too old to start on, is held with the reason on the board and takes no slot; every other run starts. Each start is
 * recorded before it begins, so a second tick cannot start it again. A pass that starts nothing says why, once for each reason (A11-359), and keeps the runs it held and why for `/api/health` (A11-363's fill figures).
 * A run that does not fit the host is passed over with why on its card (HEY-143, `host-pressure/pool-fit.ts`), and every pass asks again; the publish run and a new-ticket run are asked too.
 * A SHORT RUN THAT IS DUE TAKES ITS SLOT BEFORE THE TICKET RUNS CHOOSE (HEY-284, `short-run-turn/turn.ts`): the publish, new-ticket and check runs and a stand-off's deciding round. A new-ticket or check run that is not due starts after them.
 * One turn first: a pass asked for by code that is still running (a watch that queued a round and asked for a tick) decides after that code has finished, as it did when this awaited the reads.
 * The workspaces the watch just asked herdr to close are closed first, so the listing never reads one that is closing as a leftover or as an agent that holds a name.
 * A round or a talk session never starts beside an agent that holds its Claude session or its name: one that works holds it back, a leftover is closed.
 * What the overlap hold decides on is brought up to date from the queue alone, and a stack whose base is done is cleared.
 * A batch is planned together only while this machine's planner plans batches: otherwise each of its tickets is planned alone.
 * The instance may have been told to stop during the waits above: the stop counted the runs starting then, so a run this pass recorded now would be cut off by the exit.
 * A breaking update that is draining starts nothing: no run, no round, no talk session, no publish run and no new-ticket run, until the update has applied and the record is gone. A drained kernel reboot holds them the same way (HEY-344), and is asked again before the starts that follow a wait. A draining pass is a completed pass that ended early on purpose, so a drain that lasts is not a stalled board.
 * @param context the pool being filled
 */
export function fill(context: PoolContext): Promise<void> {
  return context.fillState.isStopping() ? stoppedPass(context) : fillPass(context);
}

async function stoppedPass(context: PoolContext): Promise<void> {
  holdForStop(context);
}

async function fillPass(context: PoolContext): Promise<void> {
  await Promise.resolve();
  if (hasClosesOut(context)) await closesSettled(context);
  const settling = settleSessions(context);
  if (settling !== null) await settling;
  const board = boardAfterSettle(context);
  if (board === null) return;
  const short = nothingToOffer(context, board.at) ?? await startDueShortRuns(context, board.at, STARTERS);
  await openBesideShortRuns(context, short.opening, startChosenRuns({ context: context, load: board.load, cores: board.cores, at: board.at, short }));
  await startWaitingRuns(context, board.at, STARTERS);
  noteFillCompleted(context);
}


function boardAfterSettle(context: PoolContext): PassBoard | null {
  followOverlaps(context);
  markApprovedRounds(context);
  if (!context.batches) updateEach(context, context.store.get().entries.filter((each) => each.phase === "queued" && each.batch !== undefined && !each.talk), leaveBatch);
  const { load, cores } = (context.deps.load ?? (() => ({ load: loadavg()[0], cores: availableParallelism() })))();
  const at = context.now();
  if (context.fillState.isStopping()) return endPass(() => holdForStop(context));
  noteFillHeld(context, heldRuns(context.store.get(), at));
  if (isHeldForDrain(context)) return null;
  forgetBoardWaits(context);
  return { load, cores, at };
}

function endPass(hold: PassHold): null {
  hold();
  return null;
}

/**
 * Whether the pool `context` drains, for an update or for a reboot: the pass has then said so, and starts nothing.
 * @param context the pool being filled
 */
function isHeldForDrain(context: PoolContext): boolean {
  if (isDraining(context)) holdForDrain(context, DRAINING, "an update is draining, so nothing starts until it has applied");
  else if (isRebootHeld(context)) holdForDrain(context, REBOOTING, REBOOTING);
  else return false;
  return true;
}

/**
 * Open the ticket runs of a pass of `context` at `at`, under a `load` on so many `cores`, the due deciding rounds of `short` first. A preflight that failed for one of those held a start, although none is chosen.
 * A pass that starts nothing because the board holds on purpose says so in `holding`, as this pass decided, not what a fresh load sample between passes would say.
 * A pass that would start runs ends any other hold before it asks the preflight, so the figures never show an ended hold while it is asked; a failing preflight's own hold stands until the answer, so a hold that lasts keeps when it began.
 * A host's own condition for starting work (`tickets.preflight`): while one fails, no ticket run starts and every queued one stays Queued, with the reason on the board. Publishing and the new-ticket writer need none of it, so they go on.
 * Each start below follows a wait (the preflight, the runs opening), so each asks again whether the instance is stopping, and a stop that came during one starts nothing after it.
 */
async function startChosenRuns({ context, load, cores, at, short }: ChosenRunsArguments): Promise<void> {
  const { preflight } = short;
  const { starts, unfit } = await chooseRuns({ context, load, cores, at, short });
  recordFitWaits(context, unfit);
  const isNone = starts.length === 0 && !preflight?.hold;
  noteFillHolding(context, isNone ? fitHold(unfit) ?? deliberateHold(context.store.get(), { load, cores, now: at }) : (context.fillState.holdReason() === PREFLIGHT_FAILING ? PREFLIGHT_FAILING : null));
  const held = preflight === undefined ? await preflightOfStarts(context, starts) : preflight.hold;
  if (!isNone) noteFillHolding(context, held === null ? null : PREFLIGHT_FAILING);
  saidWhyIdle(context, isNone ? fitHold(unfit) ?? whyNothingStarts(context.store.get(), { load, cores, now: at }) : (held === null ? null : `${held}, so no ticket run starts`));
  await openStarts(context, starts, held);
}

async function openStarts(context: PoolContext, starts: readonly Entry[], held: string | null): Promise<void> {
  if (held !== null || isShutToStarts(context)) {
    return;
  }

  recordStacks(context, starts);
  await openChosen(context, starts);
}

/** The ticket runs a pass of `context` starts at `at`, under a `load` on so many `cores`: the due deciding rounds of `short`, then those chosen beside what the due short runs took; and why each run that does not fit the host does not. */
async function chooseRuns({ context, load, cores, at, short }: ChosenRunsArguments): Promise<ChosenRuns> {
  let unfit = short.unfit;
  const chosen = await startsAfterLoginCheck(context, () => {
    const gate = fitGate(context, short.deciders);
    const queue = withStarting(context.store.get(), short.deciders);
    const isShortRunWaiting = shortRunTurns(queue, at).some(({ due }) => due);
    const next = nextStarts(queue, { load, cores, now: at, fits: gate.fits, isShortRunWaiting });
    unfit = new Map([...short.unfit, ...gate.waiting]);
    return next;
  });
  return { starts: [...short.deciders, ...chosen], unfit };
}

/**
 * Why the preflight holds the `starts` of a pass of `context`: null with none to start, or none declared.
 * @param context the pool whose starts are checked
 * @param starts the runs the pass would start
 */
const preflightOfStarts = async (context: PoolContext, starts: readonly Entry[]): Promise<string | null> => (starts.length === 0 || context.settings.preflight.length === 0 ? null : preflightHold(context));

/**
 * Open every run a pass chose ({@link nextStarts}), side by side (A11-442), and wait until each has opened or failed. A batch's tickets open as its one run, and a batch's talk sessions as their one session. Stacked review
 * rounds open one after another ({@link isMergingBaseFirst}), beside the rest. Stacked review rounds fetch and merge their base in clones they may share before they open, so they keep starting one after another. A chained round starts after the rounds before it have opened, so it asks again whether the instance is stopping.
 * @param context the pool being filled
 * @param starts the runs a pass chose to start
 */
async function openChosen(context: PoolContext, starts: readonly Entry[]): Promise<void> {
  const state: OpeningState = { begun: new Set<string>(), opening: [] };
  let rounds: Promise<void> = Promise.resolve();
  for (const entry of starts) rounds = openChosenEntry({ context, entry, starts, state, rounds });
  await context.looks.beside(allStarted([...state.opening, rounds]));
}


function openChosenEntry({ context, entry, starts, state, rounds }: RunOpening): Promise<void> {
  if (entry.talk) {
    startTalkBatch({ ctx: context, entry, begun: state.begun, opening: state.opening, store: context.store });
    return rounds;
  }
  const { removing, rebasing } = context;
  if (state.begun.has(entry.ticket.key) || removing.has(entry.ticket.key) || rebasing.has(entry.ticket.key)) return rounds;
  return openTicketRun({ context, entry, starts, state, rounds });
}

function openTicketRun({ context, entry, starts, state, rounds }: RunOpening): Promise<void> {
  const batch = entry.batch === undefined ? [entry] : starts.filter((each) => each.batch === entry.batch && !each.talk);
  if (batch.some((member) => isAwaitingPushAnswer(context, member))) return rounds;
  for (const member of batch) state.begun.add(member.ticket.key);
  if (isMergingBaseFirst(entry)) return openAfterRounds(context, entry, rounds);
  state.opening.push(batch.length > 1 ? startBatch(context, batch) : startOne(context, entry));
  return rounds;
}

/**
 * Opens a run that merges its base first: once the rounds before it are done, and while the pool is not stopping.
 * @param context the pool the run is opened in
 * @param entry the run that merges its base first
 * @param rounds the rounds it waits for
 */
async function openAfterRounds(context: PoolContext, entry: Entry, rounds: Promise<void>): Promise<void> {
  await rounds;
  if (!context.fillState.isStopping()) await startOne(context, entry);
}

/**
 * Wait for the short runs' starts, `opening`, and for `chosen`, the ticket runs being chosen and opened. The quick looks of `context` run beside a wait for starts alone (HEY-281): not while `chosen` is still choosing,
 * which {@link openChosen} opens its own wait after.
 * @param context the pool whose short runs are opened
 * @param opening the starts of the short runs
 * @param chosen the ticket runs chosen beside them
 */
function openBesideShortRuns(context: PoolContext, opening: readonly Promise<void>[], chosen: Promise<void>): Promise<void> {
  const all = allStarted([...opening, chosen]);
  return opening.length === 0 ? all : context.looks.beside(all, chosen);
}

/**
 * Wait for every start a pass chose, opened side by side (A11-442): a planned epic's independent tickets start at once, and the third does not wait for the first two to read the tracker, open their panes and settle.
 * Who starts was decided before any opened ({@link nextStarts}, overlap and slots included), so opening them together changes no choice. Each start records its own failure on its run; one that throws anyway is
 * thrown on once every other start has ended, so the pass never ends with a start still under way.
 * @param opening the starts a pass chose, each a promise that ends when it has opened
 */
async function allStarted(opening: readonly Promise<void>[]): Promise<void> {
  const settled = await Promise.allSettled(opening);
  const thrown = settled.flatMap((result) => (result.status === "rejected" ? [result.reason as unknown] : []));
  for (const later of thrown.slice(1)) log(lostLine(`a start of this pass failed beside another (${messageOf(later)})`));
  if (thrown.length > 0) throw thrown[0];
}

/**
 * Whether a queued run merges its stacked base into its branch before it opens ({@link mergeBeforeRound}): a review round on a stack. Its `git fetch` and merge run in a clone another such round may share, where two at
 * once can fail on the remote branch's lock, so these start one after another as before A11-442. PURE.
 * @param entry the queued run to check
 */
const isMergingBaseFirst = (entry: Entry): boolean => entry.review !== undefined && entry.stackBase !== undefined;
