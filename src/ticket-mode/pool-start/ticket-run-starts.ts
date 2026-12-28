/**
 * Starting a queued ticket run, a batch of them, and a talk session on a finished run: the tracker steps, the round the run starts as, its workspace and its settling.
 */
import { existsSync, rmSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { isParked } from "../board-view/crashed-blockers.ts";
import { hasPlan } from "../board-view/view-types-and-filters.ts";
import { lostLine } from "../outside-calls/outage-lines.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { isPlanning, log, messageOf, phaseOf, runChoice, runPlace, update, updateEach } from "../pool/pool-state.ts";
import { toolPinOf } from "../pool-prepare/pool-pin.ts";
import { current, prepare, prepareBatch, talkSession, writeRunFiles } from "../pool-prepare/pool-prepare.ts";
import { endCrashed } from "../pool-resume/pool-crash-retry.ts";
import { markOutcomeStale } from "../pool-settle/pool-outcome.ts";
import { withoutSettled } from "../pool-settle/pool-settled-drop.ts";
import { plannedStepsOf } from "../pool-ticket-text/pool-plan-steps.ts";
import { replanStale } from "../pool-ticket-text/pool-ticket-text.ts";
import { writeUnderWay } from "../pull-merges/outcome-file.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { leaveBatch } from "../queue/queue-entries-and-outcomes.ts";
import { recordToolPin } from "../queue/queue-pins.ts";
import { recordPlannedSteps } from "../queue/queue-run-detail.ts";
import type { RunWorker } from "../queue/queue-run-detail.types.ts";
import { finish, markRunning, markStarting, planDone } from "../queue/queue-transitions.ts";
import { shortReason } from "../queue/run-log.ts";
import { talk, talkFailed } from "../queue/talk.ts";
import { runEnvironmentOf } from "../run-environment/run-environment.ts";
import { withRunTemporaryMade } from "../run-environment/run-isolation.ts";
import { firstPrompt, OUTCOME_FILE, reviewPrompt, STALE_OUTCOME_FILE, STOP_COUNT_FILE, talkPrompt, workerFlags } from "../worker-files/worker-files.ts";
import { startAgent } from "./agent-pane-start.ts";
import type { OpenedPane } from "./index.types.ts";
import { noteRunStarted } from "./pool-figures.ts";
import { heldMergeOnce, mergeBeforeRound, NO_MERGE, withConflict } from "./stacked-round-merge.ts";
import { settleStart } from "./start-dialogs.ts";
import { isShutToStarts, unlessRebootHeld } from "./start-holds.ts";
import type { MissingRunFiles, OpenRun, PoolClock, RoundToStart, RunStartOptions, TalkBatchStart, TalkPlace } from "./ticket-run-starts.types.ts";
import { claimTicket, takeTicket } from "./tracker-start-writes.ts";

/**
 * Where a run starts (A11-219): this instance's name and this machine's host name. Over an SSH connection the page reads the remote instance's own queue, so the instance there is the remote's.
 * @param given the pool
 * @param given.settings the ticket settings, with this instance's name
 */
const workerOf = ({ settings }: PoolContext): RunWorker => ({ instance: settings.instance, host: hostname() });


/**
 * Every queued talk session of the batch starts with the one that is let start: the run is one, in one slot, and a member left behind would open a second pane.
 * @param given the talk session let start, with the pass it starts in
 * @param given.ctx the pool
 * @param given.entry the run whose talk session is let start
 * @param given.begun the keys of the runs begun in this pass
 * @param given.opening the starts of this pass under way
 * @param given.store the store of the queue
 */
export function startTalkBatch({ ctx: context, entry, begun, opening, store }: TalkBatchStart): void {
  if (begun.has(entry.ticket.key)) return;
  const together = entry.batch === undefined ? [entry] : store.get().entries.filter((each) => each.batch === entry.batch && each.talk === true && each.phase === "queued");
  for (const member of together) begun.add(member.ticket.key);
  opening.push(startTalk(context, together));
}

/**
 * Open a finished run's saved session in a new pane, for a person to talk to its agent. The outcome it ended on is marked stale, as when a person answers a
 * parked run, so the stop hook asks for a new one. A batch's tickets share the one session, so their talk sessions start together, in one pane (A11-171): `members` are
 * them, and the first leads. A session that cannot start puts the finished runs back on the board as they were, and says why in the log. The session resumes the run's own settings, which name its pinned version folder: a finished run holds no folder, so one pruned since has its hooks written again, naming this instance's. A failure after the pane opened leaves a run that is live: only one still starting goes back, and its outcome mark is taken off with it.
 * @param context the pool
 * @param members the runs whose talk sessions start together
 */
async function startTalk(context: PoolContext, members: readonly Entry[]): Promise<void> {
  const { now } = context;
  updateEach(context, members, (queue, member) => markStarting(queue, member, { now: now(), worker: workerOf(context) }));
  noteRunStarted(context);
  await startTalkSession(context, members);
}

async function startTalkSession(context: PoolContext, members: readonly Entry[]): Promise<void> {
  const [entry] = members;
  try {
    const { place, resume } = await prepareTalk(context, members);
    if (await didOpenRun({ ctx: context, entry, folder: place.folder, dir: place.dir, resume, members })) await settleStart(context, place);
  } catch (error) {
    recordTalkFailure(context, members, error);
  }
}

async function prepareTalk(context: PoolContext, members: readonly Entry[]): Promise<TalkPlace> {
  const [entry] = members;
  const keys = members.map(({ ticket }) => ticket.key);
  recordPlan(context, keys);
  const place = runPlace(context, entry);
  const resume = talkSession(context, entry);
  if (resume === undefined) throw new Error(`${entry.ticket.key} has no saved session to resume`);
  await writeMissingRunFiles({ ctx: context, entry, keys, place });
  markOutcomeStaleOf(place.dir);
  rmSync(join(place.dir, STOP_COUNT_FILE), { force: true });
  return { place, resume };
}

async function writeMissingRunFiles({ ctx: context, entry, keys, place }: MissingRunFiles): Promise<void> {
  if (entry.toolRoot === undefined || existsSync(entry.toolRoot)) {
    return;
  }

  await writeRunFiles(context, entry, { folder: place.folder, dir: place.dir });
  update(context, (queue) => recordToolPin(queue, keys, toolPinOf(context)));
}

function markOutcomeStaleOf(directory: string): void {
  const outcome = join(directory, OUTCOME_FILE);
  if (existsSync(outcome)) markOutcomeStale(directory, statSync(outcome).mtimeMs);
}

function recordTalkFailure(context: PoolContext, members: readonly Entry[], error: unknown): void {
  const [entry] = members;
  const { key } = entry.ticket;
  if (phaseOf(context, key) !== "starting") return log(lostLine(`${key}: the talk session failed after it started (${messageOf(error)})`));
  const keys = members.map(({ ticket }) => ticket.key);
  const { dir } = runPlace(context, entry);
  rmSync(join(dir, STALE_OUTCOME_FILE), { force: true });
  log(lostLine(`${keys.join(", ")}: the talk session could not start (${messageOf(error)}), so the run is back on the board as it was`));
  const failure = { now: context.now(), reason: shortReason(messageOf(error)) ?? undefined };
  updateEach(context, members.filter(({ ticket }) => phaseOf(context, ticket.key) === "starting"), (queue, memberKey) => talkFailed(queue, memberKey, failure));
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
 * @param context the pool
 * @param key the ticket key of the run
 */
export function talkTo(context: PoolContext, key: string): void {
  const { now, store } = context;
  const entry = store.get().entries.find((each) => each.ticket.key === key);
  const sharing = entry === undefined ? [] : (entry.batch === undefined ? [entry] : store.get().entries.filter((each) => each.batch === entry.batch));
  if (sharing.some(hasTalkSession)) return;
  if (entry?.review !== undefined && entry.talk !== true && entry.phase !== "finished") throw new Error(`${key} has a review round ${entry.phase === "queued" ? "queued" : "running"}: talk to it once the round has ended, as the round and a talk session would share one session`);
  if (entry === undefined || entry.phase !== "finished") throw new Error(`${key} has no finished run to talk to`);
  if (talkSession(context, entry) === undefined) throw new Error(`${key} has no saved session to resume: its transcript is gone`);
  update(context, (queue) => talk(queue, key, now()));
}


/**
 * Start one planning run for the tickets of a batch that are ready, in queue order. A ticket whose plan reached it since it was queued is
 * worked from that plan, and leaves the batch. Fewer than two left are each planned alone. A start that fails, such as a tracker that cannot
 * be read for one ticket, crashes every ticket of the batch, and a retry plans each one alone. A stop of any ticket while it was starting stopped the whole batch.
 * @param context the pool
 * @param queuedBatch the queued runs of the batch
 */
export async function startBatch(context: PoolContext, queuedBatch: readonly Entry[]): Promise<void> {
  const batch = await withoutSettled(context, queuedBatch);
  await unlessRebootHeld(context, () => beginBatch(context, batch));
}

/**
 * Records the runs of a batch as starting and opens their one planning run, or each alone when fewer than two are left to plan.
 * @param context the pool
 * @param batch the queued runs of the batch that are still wanted
 */
async function beginBatch(context: PoolContext, batch: readonly Entry[]): Promise<void> {
  const { now } = context;
  updateEach(context, batch, (queue, key) => recordToolPin(markStarting(queue, key, { now: now(), worker: workerOf(context) }), [key], toolPinOf(context)));
  noteRunStarted(context);
  await openBatchOrCrash(context, batch);
}

async function openBatchOrCrash(context: PoolContext, batch: readonly Entry[]): Promise<void> {
  try {
    await openBatch(context, batch);
  } catch (error) {
    endCrashed(context, batch.filter(({ ticket }) => phaseOf(context, ticket.key) === "starting").map(({ ticket }) => ticket.key), error);
  }
}

async function openBatch(context: PoolContext, batch: readonly Entry[]): Promise<void> {
  const { now } = context;
  const members = await planMembersOf(context, batch, now);
  if (members.length < 2) {
    await startEachAlone(context, members);
    return;
  }
  await openMembers(context, members);
}

async function openMembers(context: PoolContext, members: readonly Entry[]): Promise<void> {
  const [lead] = members;
  const { folder, dir } = await prepareBatch(context, members);
  const { workspace, pane } = await start(context, lead, { folder, dir });
  if (wasStoppedWhileStarting(context, lead.ticket.key, workspace)) return;
  updateEach(context, members, (queue, key) => markRunning(queue, key, { workspace, pane }));
  for (const member of members) claimTicket(context, member.ticket.key);
  await settleStart(context, runPlace(context, lead));
}

async function planMembersOf(context: PoolContext, batch: readonly Entry[], now: PoolClock): Promise<Entry[]> {
  const members: Entry[] = [];
  for (const entry of batch) {
    if (await isPlanReached(context, entry.ticket)) update(context, (queue) => planDone(queue, entry.ticket.key, { unattended: false, now: now() }));
    else members.push(entry);
  }
  return members;
}

async function startEachAlone(context: PoolContext, members: readonly Entry[]): Promise<void> {
  for (const member of members) await startOne(context, member);
}

/**
 * Start one run for one ticket, the rest of its batch, if it had one, being started already or waiting on a blocker. The sweep is merging this run's branch in its worktree, so the run waits, still queued, for a later tick.
 * The copy of atomaut this start writes its hooks and commands for is recorded as the start is, before any file names it.
 * The planner's round for a wait cycle plans no ticket, so a plan its ticket already has does not end it. A plan reached the ticket since it was queued, such as one a person attached or an earlier attempt left, is worked from that.
 * @param context the pool
 * @param queued the queued run to start
 */
export async function startOne(context: PoolContext, queued: Entry): Promise<void> {
  const { now } = context;
  if (context.rebasing.has(queued.ticket.key)) return;
  const unsettled = await withoutSettled(context, [queued]);
  if (unsettled.length === 0 || isShutToStarts(context)) return;
  if (queued.batch !== undefined) update(context, (queue) => leaveBatch(queue, queued.ticket.key));
  const entry = withoutKeys(queued, "batch");
  update(context, (queue) => recordToolPin(markStarting(queue, entry.ticket.key, { now: now(), worker: workerOf(context) }), [entry.ticket.key], toolPinOf(context)));
  noteRunStarted(context);
  await startQueuedRun(context, entry);
}

async function startQueuedRun(context: PoolContext, entry: Entry): Promise<void> {
  try {
    await planThenStart(context, entry);
  } catch (error) {
    endCrashed(context, [entry.ticket.key], error);
  }
}

async function planThenStart(context: PoolContext, entry: Entry): Promise<void> {
  const { now } = context;
  if (!isPlanning(context, entry)) recordPlan(context, [entry.ticket.key]);
  if (isPlanning(context, entry) && entry.cycleRound === undefined && await isPlanReached(context, entry.ticket)) {
    update(context, (queue) => planDone(queue, entry.ticket.key, { unattended: false, now: now() }));
    return;
  }
  await startRoundOf(context, entry);
}

async function startRoundOf(context: PoolContext, entry: Entry): Promise<void> {
  const started = await roundToStart(context, entry);
  if (started === null) return;
  const { round, queuedRun } = started;
  const writing = writeUnderWay(join(runPlace(context, round).dir, OUTCOME_FILE));
  if (writing !== null) await writing;
  const { folder, dir, resume } = await prepare(context, round);
  if (!(await didOpenRun({ ctx: context, entry: round, folder, dir, resume }))) return;
  await takeTicket(context, queuedRun);
  await settleStart(context, runPlace(context, queuedRun));
}

/**
 * Pick the round a queued run starts as, after its stacked base is merged in: a work run no longer waits for a person to settle an open decision, its planner settled it and a worker decides the rest. A review round may wait on its stacked base instead.
 * Only a work run reads the tracker here, so a planning run or a review round starts as it did before. A work run whose plan was stamped with a description the ticket no longer has, or that a blocker's findings reached after the plan was written, plans again before it starts.
 * @param context the pool
 * @param entry the queued run
 */
async function roundToStart(context: PoolContext, entry: Entry): Promise<RoundToStart | null> {
  const queuedRun = await replannedRun(context, entry);
  const merge = queuedRun.review === undefined || queuedRun.stackBase === undefined ? NO_MERGE : await mergeBeforeRound(context, queuedRun);
  const held = merge.held;
  const feedback = held === null ? merge.feedback : heldMergeOnce(context, queuedRun, held);
  if (held !== null && feedback === null) return needsHuman(context, entry, held);
  const round = feedback === null ? queuedRun : withConflict(queuedRun, feedback);
  return { round, queuedRun };
}

async function replannedRun(context: PoolContext, entry: Entry): Promise<Entry> {
  const isWork = !isPlanning(context, entry) && entry.review === undefined;
  const fresh = isWork ? await current(context, entry.ticket) : undefined;
  return fresh === undefined ? entry : await replanStale(context, entry, fresh);
}

function needsHuman(context: PoolContext, entry: Entry, reason: string): null {
  update(context, (queue) => finish(queue, entry.ticket.key, { outcome: { kind: "needs-human", reason }, now: context.now() }));
  return null;
}

/**
 * Whether the ticket has a plan of its own in the tracker now.
 * @param context the pool
 * @param queued the ticket to check
 */
async function isPlanReached(context: PoolContext, queued: Ticket): Promise<boolean> {
  const { settings, source } = context;
  const fresh = await source.read(queued.key);
  return fresh !== null && settings.plan !== null && hasPlan(fresh, new RegExp(settings.plan));
}

/**
 * Record the numbered steps of the plan each of `keys` starts with, read from the plan files the run was queued with, before its brief is written (A11-219). A planning run has no plan yet and records none. Throws when a plan file cannot be read, so the run does not start as if it had no plan.
 * @param context the pool
 * @param keys the ticket keys of the runs starting
 */
function recordPlan(context: PoolContext, keys: readonly string[]): void {
  for (const key of keys) {
    const steps = plannedStepsOf(context, key);
    update(context, (queue) => recordPlannedSteps(queue, key, steps));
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
async function didOpenRun({ ctx: context, entry, folder, dir, resume, members = [entry] }: OpenRun): Promise<boolean> {
  const { workspace, pane } = await start(context, entry, { folder, dir, resume });
  if (wasStoppedWhileStarting(context, entry.ticket.key, workspace)) return false;
  updateEach(context, members, (queue, key) => markRunning(queue, key, { workspace, pane }));
  log(`start: ${members.map(({ ticket }) => ticket.key).join(", ")} started in ${workspace}`);
  return true;
}

/**
 * Open the workspace and start Claude in it. Returns the workspace and its pane, or throws with herdr's reason after closing anything it opened. `first` is the prompt Claude starts with when the run's own first
 * prompt is not the one: the resume prompt of a run started again where it was (A11-279). The worker's shell carries its ticket, its branch and the host file, which `ticket:worktree` reads; a batch's run has no one ticket, and makes no worktree.
 * @param context the pool
 * @param entry the run being started
 * @param options where the run's workspace opens and what Claude is started with
 * @param options.folder the folder the workspace opens in
 * @param options.dir the run's directory
 * @param options.resume the Claude session to resume, when the run has one
 * @param options.first the prompt Claude starts with, when it is not the run's first prompt
 */
export async function start(context: PoolContext, entry: Entry, options: RunStartOptions): Promise<OpenedPane> {
  const { folder, dir, resume, first } = options;
  const runId = entry.batch ?? entry.ticket.key;
  const environment = withRunTemporaryMade(context, runEnvironmentOf(context, entry), runId);
  const { model, effort } = runChoice(context, entry);
  const cause = causeOf(entry);
  const prompt = first ?? promptFor(entry, dir, cause);
  return startAgent(context, { ...runPlace(context, entry), folder, dir, runId }, { env: environment, tail: [prompt, ...workerFlags({ name: runId, model, effort, addDirs: [dir], resume, hostFile: context.hostFile })], what: runId });
}

/**
 * Why a run starts, as the review prompt says it: asked, sent back with feedback, given new decisions, or approved.
 * @param entry the run being started
 */
function causeOf(entry: Entry): Parameters<typeof reviewPrompt>[1] {
  if (entry.asked) return "asked";
  if (entry.feedback !== undefined) return "feedback";
  return entry.decisions ? "decisions" : "approved";
}

/**
 * The prompt a run starts with when it has none of its own: the talk prompt of a talk session, else the first prompt of a run or the review prompt of a round. Built only when it is asked for.
 * @param entry the run being started
 * @param directory the run's directory
 * @param cause why a review round starts, as the review prompt says it
 */
function promptFor(entry: Entry, directory: string, cause: Parameters<typeof reviewPrompt>[1]): string {
  if (entry.talk) return talkPrompt(directory);
  return entry.review === undefined ? firstPrompt(directory) : reviewPrompt(directory, cause);
}


/**
 * Whether the run `key` is in was stopped while it was starting. The stop is the person's last word, so the workspace its start raced is closed
 * and the run stays stopped.
 * @param context the pool
 * @param key the ticket key of the run
 * @param workspace the workspace its start raced
 */
function wasStoppedWhileStarting(context: PoolContext, key: string, workspace: string): boolean {
  if (phaseOf(context, key) === "starting") return false;
  closeWorkspaceLater(context, workspace);
  return true;
}