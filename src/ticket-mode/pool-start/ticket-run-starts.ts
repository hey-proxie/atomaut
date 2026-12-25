/**
 * Starting a queued ticket run, a batch of them, and a talk session on a finished run: the tracker steps, the round the run starts as, its workspace and its settling.
 */
import { type Entry, leaveBatch } from "../queue/queue-entries-and-outcomes.ts";
import { finish, markRunning, markStarting, planDone } from "../queue/queue-transitions.ts";
import { recordToolPin } from "../queue/queue-pins.ts";
import { recordPlannedSteps, type RunWorker } from "../queue/queue-run-detail.ts";
import { talk, talkFailed } from "../queue/talk.ts";
import { hostname } from "node:os";
import { existsSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { isPlanning, log, messageOf, phaseOf, runChoice, runPlace, update, updateEach } from "../pool/pool-state.ts";
import { current, prepare, prepareBatch, talkSession, writeRunFiles } from "../pool-prepare/pool-prepare.ts";
import { noteRunStarted } from "./pool-figures.ts";
import { plannedStepsOf } from "../pool-ticket-text/pool-plan-steps.ts";
import { withoutSettled } from "../pool-settle/pool-settled-drop.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { endCrashed } from "../pool-resume/pool-crash-retry.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import { firstPrompt, OUTCOME_FILE, reviewPrompt, STALE_OUTCOME_FILE, STOP_COUNT_FILE, talkPrompt, workerFlags } from "../worker-files/worker-files.ts";
import { runEnvOf } from "../run-environment/run-environment.ts";
import { withRunTemporaryMade } from "../run-environment/run-isolation.ts";
import { toolPinOf } from "../pool-prepare/pool-pin.ts";
import { type RunPlace } from "../pool/pool-paths.ts";
import { markOutcomeStale } from "../pool-settle/pool-outcome.ts";
import { replanStale } from "../pool-ticket-text/pool-ticket-text.ts";
import { hasPlan } from "../board-view/view-types-and-filters.ts";
import { isParked } from "../board-view/pull-status-and-notes.ts";
import { type Ticket } from "../ticket-source/source.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { isShutToStarts, unlessRebootHeld } from "./start-holds.ts";
import { settleStart } from "./start-dialogs.ts";
import { startAgent } from "./agent-pane-start.ts";
import { heldMergeOnce, mergeBeforeRound, NO_MERGE, withConflict } from "./stacked-round-merge.ts";
import { claimTicket, takeTicket } from "./tracker-start-writes.ts";

/**
 * Where a run starts (A11-219): this instance's name and this machine's host name. Over an SSH connection the page reads the remote instance's own queue, so the instance there is the remote's.
 * @param given the pool
 * @param given.settings the ticket settings, with this instance's name
 */
const workerOf = ({ settings }: PoolContext): RunWorker => ({ instance: settings.instance, host: hostname() });

type StartTalkBatchPr = Readonly<{ ctx: PoolContext; entry: Entry; begun: Set<string>; opening: Promise<void>[]; store: PoolContext["store"]; }>;

/**
 * Every queued talk session of the batch starts with the one that is let start: the run is one, in one slot, and a member left behind would open a second pane.
 * @param given the talk session let start, with the pass it starts in
 * @param given.ctx the pool
 * @param given.entry the run whose talk session is let start
 * @param given.begun the keys of the runs begun in this pass
 * @param given.opening the starts of this pass under way
 * @param given.store the store of the queue
 */
export function startTalkBatch({ ctx, entry, begun, opening, store }: StartTalkBatchPr): void {
  if (begun.has(entry.ticket.key)) return;
  const together = entry.batch === undefined ? [entry] : store.get().entries.filter((e) => e.batch === entry.batch && e.talk === true && e.phase === "queued");
  together.forEach((member) => begun.add(member.ticket.key));
  opening.push(startTalk(ctx, together));
}

/**
 * Open a finished run's saved session in a new pane, for a person to talk to its agent. The outcome it ended on is marked stale, as when a person answers a
 * parked run, so the stop hook asks for a new one. A batch's tickets share the one session, so their talk sessions start together, in one pane (A11-171): `members` are
 * them, and the first leads. A session that cannot start puts the finished runs back on the board as they were, and says why in the log. The session resumes the run's own settings, which name its pinned version folder: a finished run holds no folder, so one pruned since has its hooks written again, naming this instance's. A failure after the pane opened leaves a run that is live: only one still starting goes back, and its outcome mark is taken off with it.
 * @param ctx the pool
 * @param members the runs whose talk sessions start together
 */
async function startTalk(ctx: PoolContext, members: readonly Entry[]): Promise<void> {
  const { now } = ctx;
  updateEach(ctx, members, (queue, member) => markStarting(queue, member, { now: now(), worker: workerOf(ctx) }));
  noteRunStarted(ctx);
  await startTalkSession(ctx, members);
}

async function startTalkSession(ctx: PoolContext, members: readonly Entry[]): Promise<void> {
  const [entry] = members;
  try {
    const { place, resume } = await prepareTalk(ctx, members);
    if (await openRun({ ctx, entry, folder: place.folder, dir: place.dir, resume, members })) await settleStart(ctx, place);
  } catch (err) {
    recordTalkFailure(ctx, members, err);
  }
}

async function prepareTalk(ctx: PoolContext, members: readonly Entry[]): Promise<Readonly<{ place: RunPlace; resume: string }>> {
  const [entry] = members;
  const keys = members.map(({ ticket }) => ticket.key);
  recordPlan(ctx, keys);
  const place = runPlace(ctx, entry);
  const resume = talkSession(ctx, entry);
  if (resume === undefined) throw new Error(`${entry.ticket.key} has no saved session to resume`);
  await writeMissingRunFiles({ ctx, entry, keys, place });
  markOutcomeStaleOf(place.dir);
  rmSync(join(place.dir, STOP_COUNT_FILE), { force: true });
  return { place, resume };
}

async function writeMissingRunFiles({ ctx, entry, keys, place }: Readonly<{ ctx: PoolContext; entry: Entry; keys: string[]; place: RunPlace }>): Promise<void> {
  if (entry.toolRoot !== undefined && !existsSync(entry.toolRoot)) {
    await writeRunFiles(ctx, entry, { folder: place.folder, dir: place.dir });
    update(ctx, (queue) => recordToolPin(queue, keys, toolPinOf(ctx)));
  }
}

function markOutcomeStaleOf(dir: string): void {
  const outcome = join(dir, OUTCOME_FILE);
  if (existsSync(outcome)) markOutcomeStale(dir, statSync(outcome).mtimeMs);
}

function recordTalkFailure(ctx: PoolContext, members: readonly Entry[], err: unknown): void {
  const [entry] = members;
  const { key } = entry.ticket;
  const keys = members.map(({ ticket }) => ticket.key);
  if (phaseOf(ctx, key) !== "starting") return log(`${key}: the talk session failed after it started (${messageOf(err)})`);
  const { dir } = runPlace(ctx, entry);
  rmSync(join(dir, STALE_OUTCOME_FILE), { force: true });
  log(`${keys.join(", ")}: the talk session could not start (${messageOf(err)}), so the run is back on the board as it was`);
  updateEach(ctx, members.filter(({ ticket }) => phaseOf(ctx, ticket.key) === "starting"), talkFailed);
}

/**
 * Whether a run has a talk session that is queued, starting or running, or parked: waiting for the person in its terminal.
 * @param entry the run to check
 */
const hasTalkSession = (entry: Entry): boolean => entry.talk === true && (entry.phase !== "finished" || isParked(entry));

/**
 * A person asks to talk to a run's agent. Nothing changes, and nothing is refused, when the run already has a talk session that is queued, starting, running or parked,
 * or another ticket of its batch has (a batch is one run, with one session and one pane): the second press finds the first (A11-171). Otherwise it is refused, naming why,
 * when there is no session to resume, and while a review round of the run is queued or running, since the round and the talk session would share the run's Claude
 * session (A11-154). Else the session is queued, and starts on the next pass.
 * @param ctx the pool
 * @param key the ticket key of the run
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


/**
 * Start one planning run for the tickets of a batch that are ready, in queue order. A ticket whose plan reached it since it was queued is
 * worked from that plan, and leaves the batch. Fewer than two left are each planned alone. A start that fails, such as a tracker that cannot
 * be read for one ticket, crashes every ticket of the batch, and a retry plans each one alone. A stop of any ticket while it was starting stopped the whole batch.
 * @param ctx the pool
 * @param queuedBatch the queued runs of the batch
 */
export async function startBatch(ctx: PoolContext, queuedBatch: readonly Entry[]): Promise<void> {
  const batch = await withoutSettled(ctx, queuedBatch);
  await unlessRebootHeld(ctx, () => beginBatch(ctx, batch));
}

/**
 * Records the runs of a batch as starting and opens their one planning run, or each alone when fewer than two are left to plan.
 * @param ctx the pool
 * @param batch the queued runs of the batch that are still wanted
 */
async function beginBatch(ctx: PoolContext, batch: readonly Entry[]): Promise<void> {
  const { now } = ctx;
  updateEach(ctx, batch, (queue, key) => recordToolPin(markStarting(queue, key, { now: now(), worker: workerOf(ctx) }), [key], toolPinOf(ctx)));
  noteRunStarted(ctx);
  await openBatchOrCrash(ctx, batch);
}

async function openBatchOrCrash(ctx: PoolContext, batch: readonly Entry[]): Promise<void> {
  try {
    await openBatch(ctx, batch);
  } catch (err) {
    endCrashed(ctx, batch.filter(({ ticket }) => phaseOf(ctx, ticket.key) === "starting").map(({ ticket }) => ticket.key), err);
  }
}

async function openBatch(ctx: PoolContext, batch: readonly Entry[]): Promise<void> {
  const { now } = ctx;
  const members = await planMembersOf(ctx, batch, now);
  if (members.length < 2) {
    await startEachAlone(ctx, members);
    return;
  }
  await openMembers(ctx, members);
}

async function openMembers(ctx: PoolContext, members: readonly Entry[]): Promise<void> {
  const [lead] = members;
  const { folder, dir } = await prepareBatch(ctx, members);
  const { workspace, pane } = await start(ctx, lead, { folder, dir });
  if (stoppedWhileStarting(ctx, lead.ticket.key, workspace)) return;
  updateEach(ctx, members, (queue, key) => markRunning(queue, key, { workspace, pane }));
  for (const member of members) claimTicket(ctx, member.ticket.key);
  await settleStart(ctx, runPlace(ctx, lead));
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

/**
 * Start one run for one ticket, the rest of its batch, if it had one, being started already or waiting on a blocker. The sweep is merging this run's branch in its worktree, so the run waits, still queued, for a later tick.
 * The copy of atomaut this start writes its hooks and commands for is recorded as the start is, before any file names it.
 * The planner's round for a wait cycle plans no ticket, so a plan its ticket already has does not end it. A plan reached the ticket since it was queued, such as one a person attached or an earlier attempt left, is worked from that.
 * @param ctx the pool
 * @param queued the queued run to start
 */
export async function startOne(ctx: PoolContext, queued: Entry): Promise<void> {
  const { now } = ctx;
  if (ctx.rebasing.has(queued.ticket.key) || (await withoutSettled(ctx, [queued])).length === 0 || isShutToStarts(ctx)) return;
  if (queued.batch !== undefined) update(ctx, (queue) => leaveBatch(queue, queued.ticket.key));
  const entry = withoutKeys(queued, "batch");
  update(ctx, (queue) => recordToolPin(markStarting(queue, entry.ticket.key, { now: now(), worker: workerOf(ctx) }), [entry.ticket.key], toolPinOf(ctx)));
  noteRunStarted(ctx);
  await startQueuedRun(ctx, entry);
}

async function startQueuedRun(ctx: PoolContext, entry: Entry): Promise<void> {
  try {
    await planThenStart(ctx, entry);
  } catch (err) {
    endCrashed(ctx, [entry.ticket.key], err);
  }
}

async function planThenStart(ctx: PoolContext, entry: Entry): Promise<void> {
  const { now } = ctx;
  if (!isPlanning(ctx, entry)) recordPlan(ctx, [entry.ticket.key]);
  if (isPlanning(ctx, entry) && entry.cycleRound === undefined && await planReached(ctx, entry.ticket)) {
    update(ctx, (queue) => planDone(queue, entry.ticket.key, { unattended: false, now: now() }));
    return;
  }
  await startRoundOf(ctx, entry);
}

async function startRoundOf(ctx: PoolContext, entry: Entry): Promise<void> {
  const started = await roundToStart(ctx, entry);
  if (started === null) return;
  const { round, queuedRun } = started;
  const { folder, dir, resume } = await prepare(ctx, round);
  if (!(await openRun({ ctx, entry: round, folder, dir, resume }))) return;
  await takeTicket(ctx, queuedRun);
  await settleStart(ctx, runPlace(ctx, queuedRun));
}

/**
 * Pick the round a queued run starts as, after its stacked base is merged in: a work run no longer waits for a person to settle an open decision, its planner settled it and a worker decides the rest. A review round may wait on its stacked base instead.
 * Only a work run reads the tracker here, so a planning run or a review round starts as it did before. A work run whose plan was stamped with a description the ticket no longer has, or that a blocker's findings reached after the plan was written, plans again before it starts.
 * @param ctx the pool
 * @param entry the queued run
 */
async function roundToStart(ctx: PoolContext, entry: Entry): Promise<{ round: Entry; queuedRun: Entry } | null> {
  const queuedRun = await replannedRun(ctx, entry);
  const merge = queuedRun.review !== undefined && queuedRun.stackBase !== undefined ? await mergeBeforeRound(ctx, queuedRun) : NO_MERGE;
  const held = merge.held;
  const feedback = held === null ? merge.feedback : heldMergeOnce(ctx, queuedRun, held);
  if (held !== null && feedback === null) return needsHuman(ctx, entry, held);
  const round = feedback === null ? queuedRun : withConflict(queuedRun, feedback);
  return { round, queuedRun };
}

async function replannedRun(ctx: PoolContext, entry: Entry): Promise<Entry> {
  const isWork = !isPlanning(ctx, entry) && entry.review === undefined;
  const fresh = isWork ? await current(ctx, entry.ticket) : undefined;
  return fresh !== undefined ? await replanStale(ctx, entry, fresh) : entry;
}

function needsHuman(ctx: PoolContext, entry: Entry, reason: string): null {
  update(ctx, (queue) => finish(queue, entry.ticket.key, { outcome: { kind: "needs-human", reason }, now: ctx.now() }));
  return null;
}

/**
 * Whether the ticket has a plan of its own in the tracker now.
 * @param ctx the pool
 * @param queued the ticket to check
 */
async function planReached(ctx: PoolContext, queued: Ticket): Promise<boolean> {
  const { settings, source } = ctx;
  const fresh = await source.read(queued.key);
  return fresh !== null && settings.plan !== null && hasPlan(fresh, new RegExp(settings.plan));
}

/**
 * Record the numbered steps of the plan each of `keys` starts with, read from the plan files the run was queued with, before its brief is written (A11-219). A planning run has no plan yet and records none. Throws when a plan file cannot be read, so the run does not start as if it had no plan.
 * @param ctx the pool
 * @param keys the ticket keys of the runs starting
 */
function recordPlan(ctx: PoolContext, keys: readonly string[]): void {
  for (const key of keys) {
    const steps = plannedStepsOf(ctx, key);
    update(ctx, (queue) => recordPlannedSteps(queue, key, steps));
  }
}

/**
 * Open the run's workspace and start its agent there, and record the run as running: every one of `members`, the tickets that share the one pane (`entry` alone, unless it is
 * a batch's talk session). False when a person stopped it while it started. The one line that says a run started is what `board_log`'s `start` kind reads, and every work, planning, review and batch run is marked running here.
 * @param given the pool, the run being opened and where it opens
 * @param given.ctx the pool
 * @param given.entry the run being opened
 * @param given.folder the folder the run's workspace opens in
 * @param given.dir the run's directory
 * @param given.resume the Claude session to resume, when the run has one
 * @param given.members the runs that share the one pane
 */
async function openRun({ ctx, entry, folder, dir, resume, members = [entry] }: Readonly<{ ctx: PoolContext; entry: Entry; folder: string; dir: string; resume?: string; members?: readonly Entry[] }>): Promise<boolean> {
  const { workspace, pane } = await start(ctx, entry, { folder, dir, resume });
  if (stoppedWhileStarting(ctx, entry.ticket.key, workspace)) return false;
  updateEach(ctx, members, (queue, key) => markRunning(queue, key, { workspace, pane }));
  log(`start: ${members.map(({ ticket }) => ticket.key).join(", ")} started in ${workspace}`);
  return true;
}

/**
 * Open the workspace and start Claude in it. Returns the workspace and its pane, or throws with herdr's reason after closing anything it opened. `first` is the prompt Claude starts with when the run's own first
 * prompt is not the one: the resume prompt of a run started again where it was (A11-279). The worker's shell carries its ticket, its branch and the host file, which `ticket:worktree` reads; a batch's run has no one ticket, and makes no worktree.
 * @param ctx the pool
 * @param entry the run being started
 * @param options where the run's workspace opens and what Claude is started with
 * @param options.folder the folder the workspace opens in
 * @param options.dir the run's directory
 * @param options.resume the Claude session to resume, when the run has one
 * @param options.first the prompt Claude starts with, when it is not the run's first prompt
 */
export async function start(ctx: PoolContext, entry: Entry, options: Readonly<{ folder: string; dir: string; resume?: string; first?: string }>): Promise<{ workspace: string; pane: string }> {
  const { folder, dir, resume, first } = options;
  const runId = entry.batch ?? entry.ticket.key;
  const env = withRunTemporaryMade(ctx, runEnvOf(ctx, entry), runId);
  const { model, effort } = runChoice(ctx, entry);
  const cause = entry.asked ? "asked" : entry.feedback !== undefined ? "feedback" : entry.decisions ? "decisions" : "approved";
  const prompt = first ?? (entry.talk ? talkPrompt(dir) : entry.review === undefined ? firstPrompt(dir) : reviewPrompt(dir, cause));
  return startAgent(ctx, { ...runPlace(ctx, entry), folder, dir, runId }, { env, tail: [prompt, ...workerFlags({ name: runId, model, effort, addDirs: [dir], resume, hostFile: ctx.hostFile })], what: runId });
}

/**
 * Whether the run `key` is in was stopped while it was starting. The stop is the person's last word, so the workspace its start raced is closed
 * and the run stays stopped.
 * @param ctx the pool
 * @param key the ticket key of the run
 * @param workspace the workspace its start raced
 */
function stoppedWhileStarting(ctx: PoolContext, key: string, workspace: string): boolean {
  if (phaseOf(ctx, key) === "starting") return false;
  closeWorkspaceLater(ctx, workspace);
  return true;
}