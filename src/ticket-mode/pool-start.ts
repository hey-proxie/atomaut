// @ts-check
// module: starting a run -- its workspace and agent, the start dialogs it may answer, and the fill of the free slots

import { type Entry, leaveBatch, type Queue } from "./queue/queue-entries-and-outcomes.ts";
import { log, messageOf, update, updateEach } from "./pool-state.ts";
import { closesOut, closesSettled } from "./pool-close.ts";
import { recordBlockers, recordHeads, recordProjectRepos } from "./queue/queue-transitions.ts";
import { type Blocker } from "./source.ts";
import { remoteHead } from "./stack-rebase.ts";
import { isParked } from "./board-view/pull-status-and-notes.ts";
import { withinTime } from "../install/time-limit.ts";
import { startsAfterLoginCheck } from "./claude-login-hold.ts";
import { followOverlaps, recordStacks } from "./pool-overlap.ts";
import { availableParallelism, loadavg } from "node:os";
import { talk } from "./queue/talk.ts";
import { nextStarts } from "./queue.ts";
import { isDraining } from "./pool-drain.ts";
import {
  heldRuns, noteFillCompleted, noteFillEarly, noteFillHeld, noteFillHolding,
} from "./pool-figures.ts";
import { talkSession } from "./pool-prepare.ts";
import { type PoolContext } from "./pool-context.ts";
import { settleSessions } from "./pool-sessions.ts";
import { fitGate, recordFitWaits, type Wait } from "./host-pressure/pool-fit.ts";
import { startBoardRuns, summariesOf } from "./pool-start-m1.ts";
import { DRAINING, branchToRead, cloneOfRun, deliberateHold, heldNote, isReadable, openChosen, preflightHold, projectRepos, queuedWithFreeSlots, saidWhyIdle } from "./pool-start-m2.ts";
import type { BlockerAnswer } from "./pool-start-m2.ts";
export { deliberateHold, readPaths, takeTicket } from "./pool-start-m2.ts";
export { answerStartDialog, ensureSession, isStartDialog, paneShellNotReady, settleStart, start, undoEarlyCompletion } from "./pool-start-m1.ts";

/**
 * Ask the tracker which tickets block each of `keys`, and which project each is in, and record both on each queued run: the project's repository is the
 * run's default (`project-repo.ts`), so it is read here too, from the summary the tracker holds now. Then the commit each stacked blocker's branch is at
 * is read (`readHeads`). A source that cannot say records none, so nothing waits; a key the tracker has no ticket for is recorded with none, so it starts
 * and fails on its own. Each is stamped with when it was read (`blockersReadAt`, A11-364).
 *
 * NEVER WAITS PAST `ctx.readMs`, AND NEVER THROWS FOR A FAILED OR LATE ANSWER (A11-359, A11-364). A run whose blockers have never been read is asked for on its own when the batch fails, so one ticket the tracker cannot read, or
 * cannot read in time, is the one that fails and the runs beside it are read. The runs whose blockers were read before are asked in one batch, and a batch that fails changes nothing: their last good read stands. Returns why each
 * key that could not be read could not, by key: the caller records it with when the board asks again (`pool-start-reads.ts`).
 */
export async function readBlockers(ctx: PoolContext, keys: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const { source, settings, store } = ctx;
  if (keys.length === 0) return new Map();
  // Started first, so the project read goes on beside the blocker reads: it holds no start, and a failure of it keeps the repository each run last had.
  const projects = source.projectSummaries === undefined ? undefined : summariesOf(ctx, keys);
  const entries = store.get().entries;
  const unread = keys.filter((key) => entries.find((entry) => entry.ticket.key === key)?.blockers === undefined);
  // Awaited only when the source can say: an extra turn here would delay a start that waits on nothing (see `headsToRead`).
  const answers = source.blockers === undefined ? [{ keys, found: new Map<string, readonly Blocker[]>() }]
    : await Promise.all([askEach(ctx, unread), askBlockers(ctx, keys.filter((key) => !unread.includes(key)))]).then((groups) => groups.flat());
  const { found, failed } = settled(answers);
  const summaries = projects === undefined ? undefined : await projects;
  const clones = Object.keys(settings.clones);
  // Without the tracker's summaries a repository is decided from the summary the ticket was queued with, which only a run with none yet needs: the one it was given before stays.
  const repoKeys = summaries !== undefined || source.projectSummaries === undefined ? keys : keys.filter((key) => store.get().entries.find((e) => e.ticket.key === key)?.projectRepo === undefined);
  update(ctx, (queue) => recordProjectRepos(queue, projectRepos(store.get().entries, repoKeys, summaries, clones)));
  update(ctx, (queue) => recordBlockers(queue, found, ctx.now()));
  return failed;
}

/** The blockers each answer found, by key (a key the tracker has no ticket for has none), and the reason each key of a failed answer could not be read. PURE. */
function settled(answers: readonly BlockerAnswer[]): { found: Map<string, readonly Blocker[]>; failed: Map<string, string> } {
  const found = new Map<string, readonly Blocker[]>();
  const failed = new Map<string, string>();
  for (const answer of answers) {
    if ("failure" in answer) answer.keys.forEach((key) => failed.set(key, answer.failure));
    else answer.keys.forEach((key) => found.set(key, answer.found.get(key) ?? []));
  }
  return { found, failed };
}

/** `keys`' blockers asked of the tracker in one call that is given `ctx.readMs`. No key is no call. A source that cannot say finds none. Never throws. */
async function askBlockers(ctx: PoolContext, keys: readonly string[]): Promise<BlockerAnswer[]> {
  const { source } = ctx;
  if (keys.length === 0) return [];
  if (source.blockers === undefined) return [{ keys, found: new Map() }];
  const ask = source.blockers.bind(source);
  try {
    return [{ keys, found: await withinTime(ctx.readMs, `the tracker's read of the blockers of ${keys.join(", ")}`, ask(keys)) }];
  } catch (err) {
    return [{ keys, failure: messageOf(err) }];
  }
}

/**
 * The blockers of the runs that have none read, in one call. A call that fails, or does not finish in time, is asked again one run at a time, at once, each given `ctx.readMs`: a ticket the tracker cannot read, or cannot read in time, is
 * the one that fails, and the runs beside it are read (A11-359). A single run's failure is its own.
 */
async function askEach(ctx: PoolContext, keys: readonly string[]): Promise<BlockerAnswer[]> {
  const together = await askBlockers(ctx, keys);
  if (keys.length < 2 || together.every((answer) => !("failure" in answer))) return together;
  return (await Promise.all(keys.map((key) => askBlockers(ctx, [key])))).flat();
}

/** Whether any run `isReadable` names has a clone to read in, so the heads are read this pass. */
export function headsToRead(ctx: PoolContext, keys: readonly string[]): boolean {
  const { settings, store } = ctx;
  return store.get().entries.some((entry) => isReadable(entry, keys) && cloneOfRun(settings, entry) !== undefined);
}

/**
 * Record the commit each stacked blocker's branch is at on the remote of the repository its blocked run works in, as `head` (A11-116): a branch that is not
 * pushed there has none, and is not stackable. Only the blockers a run could stack on are asked: those with a branch that are not completed, canceled or a
 * duplicate. The branches are asked at once, each given `ctx.readMs` (A11-359), so a remote that never answers costs the pass one wait and not one for each. A failed or late `ls-remote` keeps the head the blocker last had
 * and is logged once per pass, so the pass is never thrown out of.
 */
export async function readHeads(ctx: PoolContext, keys: readonly string[]): Promise<void> {
  const { git, settings, store } = ctx;
  let logged = false;
  const reads = store.get().entries.flatMap((entry) => {
    // A repository this machine does not have is no place a branch can be read from, so its blockers carry no head and none of them stacks.
    const clone = cloneOfRun(settings, entry);
    if (!isReadable(entry, keys) || clone === undefined) return [];
    return [{ entry, reads: (entry.blockers ?? []).filter(branchToRead).map(async (blocker) => {
      try {
        return [blocker.key, await withinTime(ctx.readMs, `the remote's read of ${blocker.branch}`, remoteHead(git, clone, blocker.branch))] as const;
      } catch (err) {
        if (!logged) log(`${entry.ticket.key}: the remote could not say where ${blocker.branch} is: ${messageOf(err)}`);
        logged = true;
        return [blocker.key, blocker.head ?? null] as const;
      }
    }) }];
  });
  const heads = new Map<string, Map<string, string>>();
  for (const { entry, reads: read } of reads) {
    const found = new Map<string, string>();
    const settled = await Promise.all(read);
    settled.forEach(([blocker, head]) => { if (head !== null) found.set(blocker, head); });
    heads.set(entry.ticket.key, found);
  }
  update(ctx, (queue) => recordHeads(queue, heads));
}

const STOPPING = "the instance is stopping, so no run starts";
const PREFLIGHT_FAILING = "a command of tickets.preflight fails, so no run starts";

/** The most queued runs a line says the reason of. */
const WHY_LISTED = 8;

/**
 * Start what there is room for, from what the board knows now (A11-364). It awaits no read of the tracker, the code host or a remote: those are made beside the pass (`pool-start-reads.ts`), and what they last recorded
 * is what a start is decided on. A run whose blockers or plan have never been read, or whose blockers are too old to start on, is held with the reason on the board and takes no slot; every other run starts. Each start is
 * recorded before it begins, so a second tick cannot start it again. A pass that starts nothing says why, once for each reason (A11-359), and keeps the runs it held and why for `/api/health` (A11-363's fill figures).
 * A run that does not fit the host is passed over with why on its card (HEY-143, `host-pressure/pool-fit.ts`), and every pass asks again; the publish run and a new-ticket run are asked too.
 */
export async function fill(ctx: PoolContext): Promise<void> {
  const { batches, deps, store } = ctx;
  // A stopping instance starts nothing: it is waiting for the runs that are starting to finish (A11-363).
  if (ctx.fillState.isStopping()) return holdForStop(ctx);
  // One turn first: a pass asked for by code that is still running (a watch that queued a round and asked for a tick) decides after that code has finished, as it did when this awaited the reads.
  await Promise.resolve();
  // The workspaces the watch just asked herdr to close are closed first, so the listing below never reads one that is closing as a leftover or an agent that holds a name (A11-282).
  if (closesOut(ctx)) await closesSettled(ctx);
  // A round or a talk session never starts beside an agent that holds its Claude session or its name (A11-154): one that works holds it back, a leftover is closed.
  const settling = settleSessions(ctx);
  if (settling !== null) await settling;
  // What the overlap hold decides on is brought up to date from the queue alone, and a stack whose base is done is cleared (A11-374).
  followOverlaps(ctx);
  // A batch is planned together only while this machine's planner plans batches: otherwise each of its tickets is planned alone.
  if (!batches) updateEach(ctx, store.get().entries.filter((e) => e.phase === "queued" && e.batch !== undefined && !e.talk), leaveBatch);
  const { load, cores } = (deps.load ?? (() => ({ load: loadavg()[0], cores: availableParallelism() })))();
  const at = ctx.now();
  // The instance may have been told to stop during the waits above (A11-504): the stop counted the runs starting then, so a run this pass recorded now would be cut off by the exit.
  if (ctx.fillState.isStopping()) return holdForStop(ctx);
  noteFillHeld(ctx, heldRuns(store.get(), at));
  // A breaking update that is draining (A11-169) starts nothing: no run, no round, no talk session, no publish run and no new-ticket run, until the update has applied and the record is gone.
  if (isDraining(ctx)) {
    // The pass did what a draining board does, which is start nothing: it is a completed pass that ended early on purpose, so a drain that lasts is not a stalled board (A11-363).
    noteFillHolding(ctx, DRAINING);
    noteFillCompleted(ctx);
    noteFillEarly(ctx, DRAINING);
    return saidWhyIdle(ctx, "an update is draining, so nothing starts until it has applied");
  }
  await startChosenRuns({ ctx, load, cores, at });
  await startBoardRuns(ctx, at);
  noteFillCompleted(ctx);
}

async function startChosenRuns({ ctx, load, cores, at }: Readonly<{ ctx: PoolContext; load: number; cores: number; at: number }>): Promise<void> {
  const { store } = ctx;
  let unfit: ReadonlyMap<string, Wait> = new Map();
  const starts = await startsAfterLoginCheck(ctx, () => { const gate = fitGate(ctx); unfit = gate.waiting; return nextStarts(store.get(), load, cores, at, gate.fits); });
  recordFitWaits(ctx, unfit);
  // A pass that starts nothing because the board holds on purpose says so in `holding` (A11-472): the figures then read nothing startable, as this pass decided, and not what a fresh load sample between passes would.
  // A pass that would start runs ends any other hold before it asks the preflight, so the figures never show an ended hold while it is asked; a failing preflight's own hold stands until the answer, so a hold that
  // lasts keeps when it began (A11-473).
  noteFillHolding(ctx, starts.length === 0 ? fitHold(unfit) ?? deliberateHold(store.get(), load, cores, at) : ctx.fillState.holdReason() === PREFLIGHT_FAILING ? PREFLIGHT_FAILING : null);
  // A host's own condition for starting work (`tickets.preflight`): while one fails, no ticket run starts and every queued one stays Queued, with the reason on the board.
  // Publishing and the new-ticket writer need none of it, so they go on.
  const held = starts.length === 0 || ctx.settings.preflight.length === 0 ? null : await preflightHold(ctx);
  if (starts.length > 0) noteFillHolding(ctx, held === null ? null : PREFLIGHT_FAILING);
  saidWhyIdle(ctx, starts.length === 0 ? fitHold(unfit) ?? whyNothingStarts(store.get(), load, cores, at) : held === null ? null : `${held}, so no ticket run starts`);
  // Each start below follows a wait (the preflight, the runs opening, the publish run), so each asks again whether the instance is stopping, and a stop that came during one starts nothing after it (A11-504).
  if (held === null && !ctx.fillState.isStopping()) { recordStacks(ctx, starts); await openChosen(ctx, starts); }
}

/** Why a pass starts no run when each one it would have started is `unfit` for the host (HEY-143), or null when none is. The figures are left out, so a wait that lasts is said once. PURE. */
function fitHold(unfit: ReadonlyMap<string, Wait>): string | null {
  if (unfit.size === 0) return null;
  const named = [...unfit].slice(0, WHY_LISTED).map(([key, { brief }]) => `${key} (${brief})`);
  return `${unfit.size} queued that the host cannot take now: ${named.join("; ")}${unfit.size > WHY_LISTED ? `; and ${unfit.size - WHY_LISTED} more` : ""}`;
}

/**
 * Why no queued run starts now, or null when there is nothing the pass can explain: no run is queued, or every slot is held (a full board starts nothing and says nothing). The queue is paused, the host is loaded past its
 * cores, the Claude allowance is spent until its reset (A11-434), or each queued run is held, with the reason the board shows on its card (`now` is the pool's clock, which the age of what was read is judged by, A11-364). The reasons leave out the time a retry is at, so a read that
 * keeps failing is said once. PURE.
 */
export function whyNothingStarts(queue: Queue, load: number, cores: number, now: number): string | null {
  const queued = queuedWithFreeSlots(queue);
  if (queued.length === 0) return null;
  const deliberate = deliberateHold(queue, load, cores, now);
  if (deliberate !== null) return deliberate;
  const held = queued.map((entry) => `${entry.ticket.key} (${heldNote(entry, queue, now)})`);
  return `${queued.length} queued with free slots, and none starts: ${held.slice(0, WHY_LISTED).join("; ")}${held.length > WHY_LISTED ? `; and ${held.length - WHY_LISTED} more` : ""}`;
}

/** A pass of a stopping instance: it starts nothing, and is a completed pass that ended early on purpose, saying why (A11-363). */
function holdForStop(ctx: PoolContext): void {
  noteFillHolding(ctx, STOPPING);
  noteFillCompleted(ctx);
  noteFillEarly(ctx, STOPPING);
}

/** Whether a run has a talk session that is queued, starting or running, or parked: waiting for the person in its terminal. */
const hasTalkSession = (entry: Entry): boolean => entry.talk === true && (entry.phase !== "finished" || isParked(entry));

/**
 * A person asks to talk to a run's agent. Nothing changes, and nothing is refused, when the run already has a talk session that is queued, starting, running or parked,
 * or another ticket of its batch has (a batch is one run, with one session and one pane): the second press finds the first (A11-171). Otherwise it is refused, naming why,
 * when there is no session to resume, and while a review round of the run is queued or running, since the round and the talk session would share the run's Claude
 * session (A11-154). Else the session is queued, and starts on the next pass.
 */
export function talkTo(ctx: PoolContext, key: string): void {
  const { now, store } = ctx;
  const entry = store.get().entries.find((e) => e.ticket.key === key);
  const sharing = entry === undefined ? [] : entry.batch === undefined ? [entry] : store.get().entries.filter((e) => e.batch === entry.batch);
  if (sharing.some(hasTalkSession)) return;
  if (entry?.review !== undefined && entry.talk !== true && entry.phase !== "finished") throw new Error(`${key} has a review round ${entry.phase === "queued" ? "queued" : "running"}: talk to it once the round has ended, as the round and a talk session would share one session`);
  if (entry === undefined || entry.phase !== "finished") throw new Error(`${key} has no finished run to talk to`);
  if (talkSession(ctx, entry) === undefined) throw new Error(`${key} has no saved session to resume: its transcript is gone`);
  update(ctx, (queue) => talk(queue, key, now()));
}

