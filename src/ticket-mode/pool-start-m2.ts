/**
 * Split out of `src/ticket-mode/pool-start.ts` so every part stays within 500 lines (max-lines burndown, module 40 declarations).,Moved: BlockerAnswer, DRAINING, NO_MERGE, START_WRITE_WAITS_MS, StartTalkBatchPr, allStarted, bestEffort, branchToRead, carriesMergeNote, claimTicket, cloneOfRun, deliberateHold, heldMergeOnce, heldNote, isLaterRun, isReadable, mergeBeforeRound, mergesBaseFirst, moveTicketToWorkingState, openChosen, openRun, planMembersOf, planReached, preflightHold, projectRepos, queuedWithFreeSlots, readPaths, recordPlan, retryWrite, roundToStart, saidWhyIdle, startBatch, startEachAlone, startOne, startTalk, startTalkBatch, stoppedWhileStarting, summaryOf, takeTicket, workerOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { stepPausedLine } from "./board-view/step-stack.ts";
import {
  type Entry, leaveBatch, type Queue, recordMove, replace, SETTLED,
} from "./queue/queue-entries-and-outcomes.ts";
import { fallbackLeft, withFallback } from "./fallback-once.ts";
import { isCapPlanner } from "./queue/queue-cap.ts";
import { replanStale } from "./pool-ticket-text.ts";
import { isPlanning, log, messageOf, phaseOf, runPlace, update, updateEach } from "./pool-state.ts";
import { OUTCOME_FILE, STALE_OUTCOME_FILE, STOP_COUNT_FILE } from "./worker-files.ts";
import { closeWorkspaceLater } from "./pool-close.ts";
import { plannedStepsOf } from "./pool-plan-steps.ts";
import { recordPlannedSteps, type RunWorker } from "./queue/queue-run-detail.ts";
import { hostname } from "node:os";
import {
  finish, markRunning, markStarting, planDone, recordStackBase, slotsHeld,
} from "./queue/queue-transitions.ts";
import { SAID_ONCE, startReadHold } from "./queue/start-reads.ts";
import { type Blocker, type Ticket } from "./source.ts";
import { repoOfProject } from "./project-repo.ts";
import { generatedOf } from "./generated-files/read.ts";
import {
  afterMerge, conflictFeedback, mergeBaseIn, remoteHead, stackBaseIn,
} from "./stack-rebase.ts";
import { repoOf, waitNote } from "./board-view/pull-status-and-notes.ts";
import { withoutSettled } from "./pool-settled-drop.ts";
import { withinTime } from "../install/time-limit.ts";
import { loginSentence } from "./claude-login.ts";
import { worktreePath } from "./worktree.ts";
import { claimantOf, type TicketSettings } from "./settings.ts";
import { join } from "node:path";
import { existsSync, rmSync, statSync } from "node:fs";
import { markOutcomeStale, mergeCommand } from "./pool-outcome.ts";
import { talkFailed } from "./queue/talk.ts";
import { allowanceHolds } from "./queue.ts";
import { toolPinOf } from "./pool-pin.ts";
import { recordToolPin } from "./queue/queue-pins.ts";
import { repoHoldReason } from "./repo-holds/holds.ts";
import { noteRunStarted } from "./pool-figures.ts";
import { current, prepare, prepareBatch, talkSession, writeRunFiles } from "./pool-prepare.ts";
import { hasPlan, openPulls } from "./board-view/view-types-and-filters.ts";
import { type PoolContext } from "./pool-context.ts";
import { endCrashed } from "./pool-crash-retry.ts";
import { ATTACH_WAITS_MS, isTransient, MS_PER_SECOND } from "./attach-retry.ts";
import { withoutKeys } from "../lib/without-keys.ts";
import {
  readPathsOf, settleStart, start, undoEarlyCompletion, withConflict,
} from "./pool-start-m1.ts";

/** What one ask of the tracker for the blockers of `keys` came back with: the blockers it found, or the reason it failed. */
export type BlockerAnswer = Readonly<{ keys: readonly string[]; found: ReadonlyMap<string, readonly Blocker[]> }> | Readonly<{ keys: readonly string[]; failure: string }>;

/** Whether a queued run among `keys` has a blocker whose branch is to be read (`readHeads`). PURE. */
export const isReadable = (entry: Entry, keys: readonly string[]): boolean => entry.phase === "queued" && keys.includes(entry.ticket.key) && (entry.blockers ?? []).some(branchToRead);

/** Whether a blocker's branch is to be read: it has one, and the blocker is not done, canceled or a duplicate (`readHeads`). PURE. */
export const branchToRead = (blocker: Blocker): blocker is Blocker & Readonly<{ branch: string }> => blocker.branch !== undefined && !SETTLED.has(blocker.state);

/** The repository each of `keys`' projects names, among `clones`, by key (`project-repo.ts`), read from the summaries the tracker gave or each ticket's own. PURE. */
export function projectRepos(entries: readonly Entry[], keys: readonly string[], summaries: ReadonlyMap<string, string | null> | undefined, clones: readonly string[]): Map<string, string | null> {
  return new Map(keys.map((key) => [key, repoOfProject(summaryOf(summaries, entries.find((e) => e.ticket.key === key), key), clones)]));
}

/** The summary a run's project names: the tracker's now, or, where the source cannot say, the one the ticket was queued with. A project the tracker gives none has none. PURE. */
const summaryOf = (summaries: ReadonlyMap<string, string | null> | undefined, entry: Entry | undefined, key: string): string | null | undefined =>
  summaries === undefined ? entry?.ticket.projectSummary : summaries.get(key) ?? null;

/** The clone a run's blockers' branches are read in: the one of its planned or project's repository, when this machine has it (`readHeads`). */
export function cloneOfRun(settings: TicketSettings, entry: Entry): string | undefined {
  const repo = repoOf(entry);
  const clone = repo === null ? undefined : settings.clones[repo];
  return clone !== undefined && existsSync(clone) ? clone : undefined;
}

/** A stacked review round's merge before it starts, when there is nothing to merge in, or none could be made (A11-150). */
const NO_MERGE = { held: null, feedback: null } as const;

/**
 * Read the paths each of `entries`' plans declares, and record them on the runs, all at once and each as its own read ends, so a plan that is slow to download holds no other. A plan the tracker refuses to give, or does not give
 * within `ctx.readMs` (A11-359, A11-364), or one the board cannot parse, is recorded as that run's failure, with when it is asked again, and said in the log; each other plan is read as it would be: one ticket's plan does not hold the
 * others, since a run whose plan is unread is never started, so a failing one is not started beside a run it may overlap (A11-125). A download that outlives its timeout is not cancelled, and its late files are read by the next try.
 */
export async function readPaths(ctx: PoolContext, entries: readonly Entry[]): Promise<void> {
  const reading = entries.map(({ ticket }) => readPathsOf(ctx, ticket));
  // A machine that names no plan has nothing to download: every read has ended already, so the paths are recorded in the pass that asks.
  if (ctx.settings.plan !== null) await Promise.all(reading);
}

/** Why a pass starts nothing on purpose (`holding` in the health figures): a restart does not mend either. */
export const DRAINING = "an update is draining, so no run starts until it has applied";

/**
 * Why the board holds every queued run on purpose, or null: the queue is paused, the host is loaded past its cores, the Claude allowance is spent until its reset (A11-434), or the host's Claude login is expired (HEY-120). A restart mends none of these, so `fill()`
 * records it in `holding` and the watchdog does not restart for `no-start` while it stands (A11-472). Null, like {@link whyNothingStarts}, when no run is queued or every slot is held. The load is left out of the text,
 * so a hold that lasts reads the same on every pass. PURE.
 */
export function deliberateHold(queue: Queue, load: number, cores: number, now: number): string | null {
  const queued = queuedWithFreeSlots(queue);
  if (queued.length === 0) return null;
  if (queue.paused) return `${queued.length} queued, and the queue is paused`;
  if (load > cores) return `${queued.length} queued, and the host's load is past its ${cores} cores`;
  if (allowanceHolds(queue, now)) return `${queued.length} queued, and the Claude allowance is spent until ${new Date(queue.allowance?.until ?? now).toISOString()}`;
  if (queue.claudeLogin !== undefined) return `${queued.length} queued, and ${loginSentence(queue.claudeLogin.host)}`;
  return null;
}

/** The queued runs, or none when every slot is held: a full board starts nothing and says nothing. PURE. */
export function queuedWithFreeSlots(queue: Queue): Entry[] {
  return queue.max - slotsHeld(queue) <= 0 ? [] : queue.entries.filter((entry) => entry.phase === "queued");
}

/** What holds a queued run now, as the board says it: its blockers or plan not read (or read too long ago), its repository held (HEY-109), or the wait its card shows. PURE. */
export function heldNote(entry: Entry, queue: Queue, now: number): string {
  return startReadHold(entry, now, SAID_ONCE) ?? repoHoldReason(entry, queue) ?? waitNote(entry, queue.entries) ?? (entry.talk === true ? null : stepPausedLine(entry)) ?? "nothing holds it";
}

/** Say why `fill` starts nothing, when it is not what it said last (`ctx.idleSaid`). `null` is a pass that has no reason to give, and makes the next reason new. */
export function saidWhyIdle(ctx: PoolContext, reason: string | null): void {
  if (ctx.idleSaid.isRepeat(reason)) return;
  ctx.idleSaid.keep(reason);
  if (reason !== null) log(`fill: ${reason}`);
}

/**
 * Why the host's preflight holds the starts, or null when it passes. It is asked within `ctx.readMs`: a check that throws or does not answer holds the starts as a failed one does (A11-359). The reason is `fill`'s to say, once
 * (`saidWhyIdle`), so a gate that keeps failing is not logged on every pass.
 */
export async function preflightHold(ctx: PoolContext): Promise<string | null> {
  try {
    const result = await withinTime(ctx.readMs, "the host's preflight", ctx.gate.check());
    return result.ok ? null : `the host's preflight ${result.name} does not pass (${result.reason})`;
  } catch (err) {
    return `the host's preflight could not be asked (${messageOf(err)})`;
  }
}

/**
 * Open every run a pass chose ({@link nextStarts}), side by side (A11-442), and wait until each has opened or failed. A batch's tickets open as its one run, and a batch's talk sessions as their one session. Stacked review
 * rounds open one after another ({@link mergesBaseFirst}), beside the rest.
 */
export async function openChosen(ctx: PoolContext, starts: readonly Entry[]): Promise<void> {
  const { removing, rebasing, store } = ctx;
  const begun = new Set<string>();
  const opening: Promise<void>[] = [];
  // Stacked review rounds fetch and merge their base in clones they may share before they open, so they keep starting one after another, beside the rest.
  let rounds: Promise<void> = Promise.resolve();
  for (const entry of starts) {
    // A talk session resumes a finished run's own session where it ran: no brief is written, and no plan or worktree is touched. A batch's tickets share that session: one pane (A11-171).
    if (entry.talk) { startTalkBatch({ ctx, entry, begun, opening, store }); continue; }
    if (begun.has(entry.ticket.key) || removing.has(entry.ticket.key) || rebasing.has(entry.ticket.key)) continue;
    const batch = entry.batch === undefined ? [entry] : starts.filter((e) => e.batch === entry.batch && !e.talk);
    for (const member of batch) begun.add(member.ticket.key);
    // A chained round starts after the rounds before it have opened, so it asks again whether the instance is stopping (A11-504).
    if (mergesBaseFirst(entry)) rounds = rounds.then(() => (ctx.fillState.isStopping() ? undefined : startOne(ctx, entry)));
    else opening.push(batch.length > 1 ? startBatch(ctx, batch) : startOne(ctx, entry));
  }
  await allStarted([...opening, rounds]);
}

type StartTalkBatchPr = Readonly<{ ctx: PoolContext; entry: Entry; begun: Set<string>; opening: Promise<void>[]; store: PoolContext["store"]; }>;

function startTalkBatch({ ctx, entry, begun, opening, store }: StartTalkBatchPr): void {
  if (begun.has(entry.ticket.key)) return;
  // Every queued talk session of the batch starts with the one that is let start: the run is one, in one slot, and a member left behind would open a second pane.
  const together = entry.batch === undefined ? [entry] : store.get().entries.filter((e) => e.batch === entry.batch && e.talk === true && e.phase === "queued");
  together.forEach((member) => begun.add(member.ticket.key));
  opening.push(startTalk(ctx, together));
}

/**
 * Wait for every start a pass chose, opened side by side (A11-442): a planned epic's independent tickets start at once, and the third does not wait for the first two to read the tracker, open their panes and settle.
 * Who starts was decided before any opened ({@link nextStarts}, overlap and slots included), so opening them together changes no choice. Each start records its own failure on its run; one that throws anyway is
 * thrown on once every other start has ended, so the pass never ends with a start still under way.
 */
async function allStarted(opening: readonly Promise<void>[]): Promise<void> {
  const thrown = (await Promise.allSettled(opening)).flatMap((result) => (result.status === "rejected" ? [result.reason as unknown] : []));
  for (const later of thrown.slice(1)) log(`a start of this pass failed beside another (${messageOf(later)})`);
  if (thrown.length > 0) throw thrown[0];
}

/**
 * Whether a queued run merges its stacked base into its branch before it opens ({@link mergeBeforeRound}): a review round on a stack. Its `git fetch` and merge run in a clone another such round may share, where two at
 * once can fail on the remote branch's lock, so these start one after another as before A11-442. PURE.
 */
const mergesBaseFirst = (entry: Entry): boolean => entry.review !== undefined && entry.stackBase !== undefined;

/**
 * Open a finished run's saved session in a new pane, for a person to talk to its agent. The outcome it ended on is marked stale, as when a person answers a
 * parked run, so the stop hook asks for a new one. A batch's tickets share the one session, so their talk sessions start together, in one pane (A11-171): `members` are
 * them, and the first leads. A session that cannot start puts the finished runs back on the board as they were, and says why in the log.
 */
async function startTalk(ctx: PoolContext, members: readonly Entry[]): Promise<void> {
  const { now } = ctx;
  const [entry] = members;
  const { key } = entry.ticket;
  const keys = members.map(({ ticket }) => ticket.key);
  updateEach(ctx, members, (queue, member) => markStarting(queue, member, now(), workerOf(ctx)));
  noteRunStarted(ctx);
  try {
    recordPlan(ctx, keys);
    const place = runPlace(ctx, entry);
    const resume = talkSession(ctx, entry);
    if (resume === undefined) throw new Error(`${key} has no saved session to resume`);
    // The session resumes the run's own settings, which name its pinned version folder. A finished run holds no folder (A11-169), so one pruned since has its hooks written again, naming this instance's.
    if (entry.toolRoot !== undefined && !existsSync(entry.toolRoot)) {
      await writeRunFiles(ctx, entry, place.folder, place.dir);
      update(ctx, (queue) => recordToolPin(queue, keys, toolPinOf(ctx)));
    }
    const outcome = join(place.dir, OUTCOME_FILE);
    if (existsSync(outcome)) markOutcomeStale(place.dir, statSync(outcome).mtimeMs);
    rmSync(join(place.dir, STOP_COUNT_FILE), { force: true });
    if (await openRun(ctx, entry, place.folder, place.dir, resume, members)) await settleStart(ctx, place);
  } catch (err) {
    // A failure after the pane opened leaves a run that is live: only one still starting goes back, and its outcome mark is taken off with it.
    if (phaseOf(ctx, key) !== "starting") return log(`${key}: the talk session failed after it started (${messageOf(err)})`);
    const { dir } = runPlace(ctx, entry);
    rmSync(join(dir, STALE_OUTCOME_FILE), { force: true });
    log(`${keys.join(", ")}: the talk session could not start (${messageOf(err)}), so the run is back on the board as it was`);
    updateEach(ctx, members.filter(({ ticket }) => phaseOf(ctx, ticket.key) === "starting"), talkFailed);
  }
}

/**
 * Start one planning run for the tickets of a batch that are ready, in queue order. A ticket whose plan reached it since it was queued is
 * worked from that plan, and leaves the batch. Fewer than two left are each planned alone. A start that fails, such as a tracker that cannot
 * be read for one ticket, crashes every ticket of the batch, and a retry plans each one alone.
 */
async function startBatch(ctx: PoolContext, queuedBatch: readonly Entry[]): Promise<void> {
  const { now } = ctx;
  const batch = await withoutSettled(ctx, queuedBatch);
  updateEach(ctx, batch, (queue, key) => recordToolPin(markStarting(queue, key, now(), workerOf(ctx)), [key], toolPinOf(ctx)));
  noteRunStarted(ctx);
  try {
    const members = await planMembersOf(ctx, batch, now);
    if (members.length < 2) { await startEachAlone(ctx, members); return; }
    const [lead] = members;
    const { folder, dir } = await prepareBatch(ctx, members);
    const { workspace, pane } = await start(ctx, lead, folder, dir);
    // A stop of any ticket while it was starting stopped the whole batch.
    if (stoppedWhileStarting(ctx, lead.ticket.key, workspace)) return;
    updateEach(ctx, members, (queue, key) => markRunning(queue, key, workspace, pane));
    for (const member of members) claimTicket(ctx, member.ticket.key);
    await settleStart(ctx, runPlace(ctx, lead));
  } catch (err) {
    endCrashed(ctx, batch.filter(({ ticket }) => phaseOf(ctx, ticket.key) === "starting").map(({ ticket }) => ticket.key), err);
  }
}

async function planMembersOf(ctx: PoolContext, batch: readonly Entry[], now: () => number): Promise<Entry[]> {
  const members: Entry[] = [];
  for (const entry of batch) {
    if (await planReached(ctx, entry.ticket)) update(ctx, (queue) => planDone(queue, entry.ticket.key, { unattended: false, now: now() }));
    else members.push(entry);
  }
  return members;
}

async function startEachAlone(ctx: PoolContext, members: readonly Entry[]): Promise<void> {
  for (const member of members) await startOne(ctx, member);
}

/** Start one run for one ticket, the rest of its batch, if it had one, being started already or waiting on a blocker. */
async function startOne(ctx: PoolContext, queued: Entry): Promise<void> {
  const { now } = ctx;
  // The sweep is merging this run's branch in its worktree: the run waits, still queued, for a later tick (A11-150).
  if (ctx.rebasing.has(queued.ticket.key) || (await withoutSettled(ctx, [queued])).length === 0 || ctx.fillState.isStopping()) return;
  if (queued.batch !== undefined) update(ctx, (queue) => leaveBatch(queue, queued.ticket.key));
  const entry = withoutKeys(queued, "batch");
  // The copy of atomaut this start writes its hooks and commands for is recorded as the start is, before any file names it (A11-169).
  update(ctx, (queue) => recordToolPin(markStarting(queue, entry.ticket.key, now(), workerOf(ctx)), [entry.ticket.key], toolPinOf(ctx)));
  noteRunStarted(ctx);
  try {
    if (!isPlanning(ctx, entry)) recordPlan(ctx, [entry.ticket.key]);
    // The planner's round for a wait cycle plans no ticket, so a plan its ticket already has does not end it (A11-497).
    if (isPlanning(ctx, entry) && entry.cycleRound === undefined && await planReached(ctx, entry.ticket)) {
      // A plan reached the ticket since it was queued, such as one a person attached or an earlier attempt left: it is worked from that.
      update(ctx, (queue) => planDone(queue, entry.ticket.key, { unattended: false, now: now() }));
      return;
    }
    const started = await roundToStart(ctx, entry);
    if (started === null) return;
    const { round, queuedRun } = started;
    const { folder, dir, resume } = await prepare(ctx, round);
    if (!(await openRun(ctx, round, folder, dir, resume))) return;
    await takeTicket(ctx, queuedRun);
    await settleStart(ctx, runPlace(ctx, queuedRun));
  } catch (err) {
    endCrashed(ctx, [entry.ticket.key], err);
  }
}

/** Where a run starts (A11-219): this instance's name and this machine's host name. Over an SSH connection the page reads the remote instance's own queue, so the instance there is the remote's. */
const workerOf = ({ settings }: PoolContext): RunWorker => ({ instance: settings.instance, host: hostname() });

/**
 * Open the run's workspace and start its agent there, and record the run as running: every one of `members`, the tickets that share the one pane (`entry` alone, unless it is
 * a batch's talk session). False when a person stopped it while it started.
 */
async function openRun(ctx: PoolContext, entry: Entry, folder: string, dir: string, resume?: string, members: readonly Entry[] = [entry]): Promise<boolean> {
  const { workspace, pane } = await start(ctx, entry, folder, dir, resume);
  if (stoppedWhileStarting(ctx, entry.ticket.key, workspace)) return false;
  updateEach(ctx, members, (queue, key) => markRunning(queue, key, workspace, pane));
  // The one line that says a run started (A11-478): `board_log`'s `start` kind reads it, and every work, planning, review and batch run is marked running here.
  log(`start: ${members.map(({ ticket }) => ticket.key).join(", ")} started in ${workspace}`);
  return true;
}

/**
 * Whether the run `key` is in was stopped while it was starting. The stop is the person's last word, so the workspace its start raced is closed
 * and the run stays stopped.
 */
function stoppedWhileStarting(ctx: PoolContext, key: string, workspace: string): boolean {
  if (phaseOf(ctx, key) === "starting") return false;
  closeWorkspaceLater(ctx, workspace);
  return true;
}

/** Record the numbered steps of the plan each of `keys` starts with, read from the plan files the run was queued with, before its brief is written (A11-219). A planning run has no plan yet and records none. Throws when a plan file cannot be read, so the run does not start as if it had no plan. */
function recordPlan(ctx: PoolContext, keys: readonly string[]): void {
  for (const key of keys) {
    const steps = plannedStepsOf(ctx, key);
    update(ctx, (queue) => recordPlannedSteps(queue, key, steps));
  }
}

async function roundToStart(ctx: PoolContext, entry: Entry): Promise<{ round: Entry; queuedRun: Entry } | null> {
  // A work run no longer waits for a person to settle an open decision (A11-257): its planner settled it, and a worker decides the rest. A review round may wait on its stacked base instead. Only a work run
  // reads the tracker here, so a planning run or a review round starts as it did before.
  const isWork = !isPlanning(ctx, entry) && entry.review === undefined;
  const fresh = isWork ? await current(ctx, entry.ticket) : undefined;
  // A work run whose plan was stamped with a description the ticket no longer has, or that a blocker's findings reached after the plan was written, plans again before it starts (A11-167).
  const queuedRun = fresh !== undefined ? await replanStale(ctx, entry, fresh) : entry;
  const merge = queuedRun.review !== undefined && queuedRun.stackBase !== undefined ? await mergeBeforeRound(ctx, queuedRun) : NO_MERGE;
  const held = merge.held;
  const feedback = held === null ? merge.feedback : heldMergeOnce(ctx, queuedRun, held);
  if (held !== null && feedback === null) { update(ctx, (queue) => finish(queue, entry.ticket.key, { kind: "needs-human", reason: held }, ctx.now())); return null; }
  const round = feedback === null ? queuedRun : withConflict(queuedRun, feedback);
  return { round, queuedRun };
}

/**
 * A stacked review round `entry` whose blocker branch the board could not merge, for a reason other than a conflict, starts anyway, once (A11-490): the fallback is recorded as taken on the pool's queue (`ctx`), and the
 * round's feedback says the board's merge failed, why (`held`), and the command that makes it. Null once the fallback is spent: the run then parks as it did.
 */
function heldMergeOnce(ctx: PoolContext, entry: Entry, held: string): string | null {
  const base = entry.stackBase;
  if (base === undefined || !fallbackLeft(entry, "blocker-merge") || !carriesMergeNote(entry)) return null;
  update(ctx, (queue) => replace(queue, entry.ticket.key, (each) => withFallback(each, "blocker-merge")));
  log(`${entry.ticket.key}: ${held}, so its round starts anyway, once, with the merge left to its worker, instead of parking it for a person`);
  return `The board could not merge ${base.key}'s branch into yours before this round: ${held}. Merge it first in \`${base.repo}\` with \`${mergeCommand(base.branch)}\`, resolve what it reports and push, then answer the rest of this round.`;
}

/** Whether the round `entry` would carry a note of the held merge: a worker's round with feedback of its own, or one a person asked for. An approval round keeps its brief as it is, and a planner's round changes no code. PURE. */
const carriesMergeNote = (entry: Entry): boolean => withConflict(entry, "") !== entry && !isCapPlanner(entry) && entry.standoff?.stage !== "planner";

/**
 * Merge a stacked review round's blocker branch in before it starts, so the round begins on the merged branch (A11-116, A11-150). Returns why the run cannot
 * start on it, and, when the merge conflicted, the feedback the round starts with: the conflict lines, so that the round merges the base in first. A merge that
 * fails for another reason is `held`: its round starts once with the merge left to the worker ({@link heldMergeOnce}, A11-490), and after that ends the run needing a person's look.
 */
async function mergeBeforeRound(ctx: PoolContext, entry: Entry): Promise<{ held: string | null; feedback: string | null }> {
  const { git, now, settings, store } = ctx;
  const key = entry.ticket.key;
  const record = entry.stackBase;
  const clone = record === undefined ? undefined : settings.clones[record.repo];
  if (record === undefined || clone === undefined) return NO_MERGE;
  // The lock is taken before the first await, in the same turn as the sweep's check (`rebaseOneStack`), so no merge runs in this worktree beside this one.
  ctx.rebasing.add(key);
  try {
    const head = await remoteHead(git, clone, record.branch);
    if (head === null || head === record.sha) return NO_MERGE;
    const result = await mergeBaseIn({ git, worktree: worktreePath(settings.worktreeRoot, key, record.repo), own: entry.ticket.branch, base: record });
    update(ctx, (queue) => recordStackBase(queue, key, afterMerge(stackBaseIn(queue, key, record), head, result, now())));
    if (result.ok) return NO_MERGE;
    if (result.conflict === undefined) return { held: `Merging ${record.key} into the branch ${result.reason}`, feedback: null };
    const pulls = openPulls(store.get().entries.find((e) => e.ticket.key === key) ?? entry);
    return { held: null, feedback: conflictFeedback(pulls.filter((pr) => pr.repo === record.repo).map((pr) => pr.url), record, { files: result.conflict, generated: generatedOf(ctx, record.repo) }) };
  } finally {
    ctx.rebasing.delete(key);
  }
}

/**
 * What a run does in the tracker once its agent is open: a work run puts the ticket back first when the tracker's integration completed it between plan steps, then moves it to the working state, and a
 * work or planning run claims it for this instance. A review round moves nothing it has not moved and claims nothing, and a talk session does neither. Every step is idempotent, so a run adopted after a
 * restart (A11-240) takes the steps its start was cut short of.
 */
export async function takeTicket(ctx: PoolContext, run: Entry): Promise<void> {
  if (!isPlanning(ctx, run)) {
    // A later step may be queued before the tracker's integration completes the ticket on the merge of the step before it (A11-178): put back first, so the move below finds it started.
    if (run.review === undefined && isLaterRun(run)) await undoEarlyCompletion(ctx, run);
    moveTicketToWorkingState(ctx, run.ticket.key);
  }
  if (run.review === undefined && run.talk !== true) claimTicket(ctx, run.ticket.key);
}

/** Whether `run` carries on a ticket whose earlier pull requests merged: a later plan step, or what remains of a merged partial run (HEY-225). PURE. */
const isLaterRun = (run: Entry): boolean => (run.steps ?? []).length > 0 || run.continues !== undefined;

const START_WRITE_WAITS_MS = ATTACH_WAITS_MS.slice(0, 2);

/**
 * Tell the tracker a worker has started on the ticket, by moving it to this machine's working state, and keep the state it moved it out of on
 * the run, so the board can put it back. Nothing waits on the move and nothing turns on it, so a failure is written to the board's log rather
 * than stopping the run. The move is kept in `pendingMoves` until it has resolved, so a restore that comes first waits for it.
 */
function moveTicketToWorkingState(ctx: PoolContext, key: string): void {
  const { pendingMoves, settings, source } = ctx;
  const { workingState } = settings;
  const move = source.moveToWorkingState?.bind(source);
  if (workingState === null || move === undefined) return;
  // Started inside a promise, so even a source that throws before it answers cannot reach the run.
  const pending: Promise<void> = Promise.resolve().then(() => bestEffort(ctx, () => move(key, workingState)))
    .then(({ moved, note }) => {
      if (moved !== null) update(ctx, (queue) => recordMove(queue, key, moved));
      if (note !== null) log(note);
    }, (err) => log(`${key} could not be moved to ${workingState}: ${messageOf(err)}`));
  pendingMoves.set(key, pending);
  void pending.then(() => { if (pendingMoves.get(key) === pending) pendingMoves.delete(key); });
}

/**
 * Tell the tracker this instance holds the ticket, as a run starts on it to plan or to implement it (A11-168): another instance's queue reads the claim and does not queue the
 * ticket, and this instance's own finished run is not taken for another's. The tracker writes nothing when this instance's claim is already the latest. As with the move to the
 * working state, nothing waits on it and nothing turns on it: a failure goes to the board's log, and the run goes on.
 */
function claimTicket(ctx: PoolContext, key: string): void {
  const { settings, source } = ctx;
  const claim = source.claim?.bind(source);
  if (claim === undefined) return;
  // Started inside a promise, so even a source that throws before it answers cannot reach the run.
  void Promise.resolve().then(() => bestEffort(ctx, () => claim(key, claimantOf(settings))))
    .catch((err) => log(`${key} could not be claimed in the tracker: ${messageOf(err)}`));
}

/**
 * A tracker write a run makes as it starts, which nothing waits on and nothing turns on (A11-345): a failure of the network or a 5xx is tried again after the first two waits of a plan attach ({@link ATTACH_WAITS_MS}: 5 s and 30 s, so a move that
 * keeps failing holds a restore of the ticket's state no longer than that), and the write that still fails throws to the caller, which writes it to the board's log. The run itself never waits on it and never crashes on it.
 */
async function bestEffort<T>(ctx: PoolContext, write: () => Promise<T>): Promise<T> {
  for (let tried = 0; ; tried += 1) {
    try {
      return await write();
    } catch (err) {
      await retryWrite(ctx, err, tried);
    }
  }
}

async function retryWrite(ctx: PoolContext, err: unknown, tried: number): Promise<void> {
  if (!isTransient(err) || tried >= START_WRITE_WAITS_MS.length) throw err;
  log(`a tracker write at a run's start failed (${messageOf(err)}); trying again in ${START_WRITE_WAITS_MS[tried] / MS_PER_SECOND} s`);
  await ctx.wait(START_WRITE_WAITS_MS[tried]);
}

/** Whether the ticket has a plan of its own in the tracker now. */
async function planReached(ctx: PoolContext, queued: Ticket): Promise<boolean> {
  const { settings, source } = ctx;
  const fresh = await source.read(queued.key);
  return fresh !== null && settings.plan !== null && hasPlan(fresh, new RegExp(settings.plan));
}
