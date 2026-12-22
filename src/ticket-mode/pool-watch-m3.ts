/**
 * Split out of `src/ticket-mode/pool-watch.ts` so every part stays within 500 lines (max-lines burndown, module 42 declarations).,Moved: BlocksToAsk, CheckedRun, DECISION_NOTE, DIALOG_NOTE, FeedbackRead, FeedbackReads, GONE_ANSWERS, HOUR_MS, MERGE_FLOW_TTL_MS, PUBLISH_LIMIT_MS, PublishEnd, ReadNote, ReviewedRun, WAITING_LINE, WRITER_LIMIT_MS, WatchOneParkedPr, beginFeedbackWatch, blockedByRound, fillPass, followUpdatesFromMain, isUnreadable, listingRun, mergeFlowOf, movedFrom, passOnce, questionOnFile, queueFeedbackRound, readSessionIds, recordHeads, rememberedHeadsOf, rereadUnreadable, routeStandoff, settlePublishEnd, settleWriterEnd, tick, watch, watchOneParked, watchOneWriter, watchParked, watchPublish, watchWriters, writerOverdue. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readAgentsAsync } from "../herdr-agents.ts";
import {
  missedAgain, publishPlace, runMembers, runPlace, update, updateEach, writerPlace,
} from "./pool-state.ts";
import { headCommitsOf, pullHeadsOf, resettleRefusedPlans, settle } from "./pool-settle.ts";
import { type RunPlace } from "./pool-paths.ts";
import { feedbackRound, observePublish, unpark } from "./queue/queue-transitions.ts";
import { standingFindings } from "./pool-feedback-round-end.ts";
import { fill } from "./pool-start.ts";
import { refreshStartReads } from "./pool-start-reads.ts";
import { join } from "node:path";
import { OUTCOME_FILE, WAITING_FILE } from "./worker-files.ts";
import { existsSync, readFileSync } from "node:fs";
import { QUESTION_CHARS } from "./pool-outcome.ts";
import { isParked } from "./board-view/pull-status-and-notes.ts";
import {
  type Entry, type PublishRun, type Queue, type WriterRun,
} from "./queue/queue-entries-and-outcomes.ts";
import { reseatMoved, resumeAfterRestart } from "./pool-resume.ts";
import { endPublish, endWriter } from "./pool-board-runs.ts";
import { isCheckRun, MIGRATION_LIMIT_MS, VERIFIER_LIMIT_MS } from "./after-merge/verify.ts";
import {
  moveOutcomeHeads, recordBlockAsked, recordOutcomeHeads, recordPullHeads,
} from "./queue/queue-pull-heads.ts";
import { type StaleBlock, stampedBlocks } from "./board-view/stale-block.ts";
import { reviewerDialogNote } from "./board-view/reviewer-dialog-note.ts";
import { recordReviewerDialog } from "./queue/queue-reviewer-dialog.ts";
import { decisionNoteOf } from "./decision-verdict.ts";
import { type Noted, recordDecisionVerdict } from "./queue/queue-decision-verdict.ts";
import { observeWriter, writerResumed, writerWaiting } from "./queue.ts";
import { openPulls } from "./board-view/view-types-and-filters.ts";
import type { PullFeedback } from "../plugins/contracts/code-host.ts";
import { startStandoffRound } from "./pool-standoff.ts";
import { type PoolContext } from "./pool-context.ts";
import { forceDrain } from "./pool-drain.ts";
import { releaseTicketWaits } from "./pool-ticket-wait.ts";
import { settleQueuedRounds } from "./pool-round-pulls.ts";
import { watchCiSpend } from "./ci-spend/watch.ts";
import { readoptCrashed } from "./pool-readopt.ts";
import { type CheckAnswer } from "./pool-checks.ts";
import { type QueueAnswer } from "./pool-merge-queue.ts";
import { foreignRedsOf, type ForeignReds } from "./pool-foreign-checks.ts";
import { reseatRuns } from "./pool-reseat.ts";
import { reconcileExposure } from "./pool-exposure.ts";
import { refreshHostAlerts } from "./host-alerts.ts";
import { refreshClaudeLogin } from "./claude-login-hold.ts";
import { keepLiaisonSeat } from "./liaison/seat.ts";
import { markedHeads } from "./board-view/not-merging.ts";
import type { MergeFlow } from "../plugins/contracts/code-host.ts";
import { sweepRunTmp } from "./run-isolation.ts";
import { retryCrashed } from "./pool-crash-retry.ts";
import { recoverCrashed } from "./pool-crash-recovery.ts";
import { syncUnreadPulls } from "./pool-unread-pulls.ts";
import {
  ageCiHolds, checksRoundOptions, clearOverStaleBlocks, closeLeftWorkspace, dialogAnswered,
  endIfPublishMissed, endIfWriterMissed, finishWriterOutcome, finishedNow, keepPassRecord,
  newOutcome, noteWaits, publishStopped, readFeedback, readFlowOrNull, recordQueueAnswer,
  selfLoginOf, stoppedWithoutOutcome, stoppedWorking,
} from "./pool-watch-m1.ts";
import {
  HERDR_READ_MS, WRITER_ANSWER_WAIT_MS, WRITER_GRILL_LIMIT_MS, conflictAware, endsUnreadable,
  headUpdatedFromMain, markLive, readPublishResult, resume, watchRunning,
  withMergeableForBlocked,
} from "./pool-watch-m2.ts";
import type { RoundToQueue } from "./pool-watch-m2.ts";

/** The longest a publish run may take. Posting a few messages takes a minute or two. */
const PUBLISH_LIMIT_MS = 30 * 60_000;

const HOUR_MS = 60 * 60_000;

/** The longest a quick new-ticket run may take, from its start. */
const WRITER_LIMIT_MS = 30 * 60_000;

/** What a grill run's card says its agent waits on, when no question can be read from the stop hook's file. */
const WAITING_LINE = "Its agent is waiting for you in its terminal.";

/** What herdr answers for a seat or pane that has ended, which every caller reads as gone and which the journal does not need on every pass. */
const GONE_ANSWERS = ["agent_not_found", "pane_not_found"];

/** What a feedback pass reads of the finished runs before it answers them: every finished run's pull request reads, and the red checks that fail on another run's pull request too (A11-179). */
type FeedbackReads = Readonly<{ reads: { entry: Entry; reads: { url: string; read: PullFeedback | null }[] }[]; foreign: ForeignReds }>;

/**
 * The pass before the finished runs: the CI spend watch beside it, which never throws and is not waited for (A11-261), the stale blocks cleared, and the queued rounds settled — a queued round holds the files of the pull requests it names until one is read merged or closed (A11-298) — before the finished runs, which may return early. Then every finished run's pull requests are read before any is answered: a red check that another run's pull request fails too is not this run's (A11-179). Null when the pass ends before the answers.
 * @param ctx the pool's context
 */
export async function beginFeedbackWatch(ctx: PoolContext): Promise<FeedbackReads | null> {
  void watchCiSpend(ctx);
  clearOverStaleBlocks(ctx);
  await settleQueuedRounds(ctx);
  const finished = ctx.store.get().entries.filter((entry) => entry.phase === "finished" && openPulls(entry).length > 0);
  syncUnreadPulls(ctx);
  if (finished.length === 0) return null;
  const self = await selfLoginOf(ctx);
  if (self === null) return null;
  const reads = await readFeedback(ctx, finished, self);
  return { reads, foreign: foreignRedsOf(ctx, reads.map(({ entry, reads: pulls }) => ({ entry, open: pulls.filter((pull): pull is { url: string; read: PullFeedback } => pull.read?.state === "open") }))) };
}

/** A finished run's reads as the pass recorded them: the run as the queue holds it, its readable pull requests and the open ones. */
export type FeedbackRead = Readonly<{ entry: Entry; readable: readonly { url: string; read: PullFeedback }[]; open: readonly { url: string; read: PullFeedback }[] }>;

/** A finished run's reads as the pass answered its red checks: the run as the queue holds it, its readable and open pull requests, and the check answer. */
export type CheckedRun = Readonly<{ entry: Entry; readable: readonly { url: string; read: PullFeedback }[]; open: readonly { url: string; read: PullFeedback }[]; checks: CheckAnswer }>;

/** A finished run's reads as the pass answered its merge queue and its reviewer: the run as the queue holds it, its readable and open pull requests, and the three answers. */
export type ReviewedRun = Readonly<{ entry: Entry; readable: readonly { url: string; read: PullFeedback }[]; open: readonly { url: string; read: PullFeedback }[]; checks: CheckAnswer; removals: QueueAnswer; reviewer: readonly string[] }>;

/** A finished run and the stale blocks the board starts a round for in this watch (A11-352). */
export type BlocksToAsk = Readonly<{ run: ReviewedRun; blocks: readonly StaleBlock[] }>;

/** One pass: watch the live runs, then fill free slots. Passes never overlap; a call during a pass runs one more pass after it. */
export async function tick(ctx: PoolContext): Promise<void> {
  const pass = ctx.tickState;
  if (pass.busy) {
    pass.again = true;
    return;
  }
  pass.busy = true;
  try {
    do {
      pass.again = false;
      await passOnce(ctx);
      await fillPass(ctx);
    } while (pass.again);
  } finally {
    pass.busy = false;
  }
}

async function passOnce(ctx: PoolContext): Promise<void> {
  await watch(ctx);
  // A run whose restored pane lost its environment is started again with it, before it is resumed (A11-279).
  const reseating = reseatRuns(ctx);
  if (reseating !== null) await reseating;
  // The board's and the terminal's serves are checked and put back, at the instance's first pass and as it runs (A11-279).
  const checking = reconcileExposure(ctx);
  if (checking !== null) await checking;
  // What is wrong with the host is put on the board's banner after the serves, so a serve that came back clears its alert in this pass; the slow reads of the host run beside the pass, not in it (A11-279).
  refreshHostAlerts(ctx);
  refreshClaudeLogin(ctx);
  keepLiaisonSeat(ctx);
  // The private temp directories of runs that hold no workspace any more are removed, within a budget of entries a pass (A11-279).
  const sweeping = sweepRunTmp(ctx);
  if (sweeping !== undefined) await sweeping;
}

async function fillPass(ctx: PoolContext): Promise<void> {
  // A draining update's deadline (A11-169): the runs still live are stopped and queued again before the pass fills slots, which a drain starts nothing in.
  const draining = forceDrain(ctx);
  if (draining !== null) await draining;
  // A run whose worker waits on a ticket not done lets go of its slot and its files, and is queued behind it, before the pass fills slots (A11-272).
  const releasing = releaseTicketWaits(ctx);
  if (releasing !== null) await releasing;
  // A run held for its ticket's CI spend has seen one more pass; after two it is released, and this pass's fill may start it (A11-261).
  ageCiHolds(ctx);
  // A run that crashed on a transient network error is queued again once its back-off has passed, so this pass's fill may start it (A11-345).
  retryCrashed(ctx);
  // One that used its retries is queued again once its back-off has passed and the board's own network calls succeed (A11-399).
  recoverCrashed(ctx);
  // What a start is decided on is read beside the pass, and a read that ends wakes it (A11-364): the fill below awaits none, and decides from what was last recorded.
  refreshStartReads(ctx, () => tick(ctx));
  await fill(ctx);
  // After the fill, which decides who starts: what each queued run waits on, and since when, so a wait on the same ticket for hours is listed (A11-298). Written only when a wait began, changed or ended.
  noteWaits(ctx);
}

/** Read each live and parked run's status once: record any live run that has ended, and resume any parked one a person has answered. */
async function watch(ctx: PoolContext): Promise<void> {
  const { claudeSessions, session } = ctx;
  // The two listings are asked of herdr without holding the loop (A11-282): a synchronous call held every write and every card for as long as herdr took, on every pass.
  const agents = await readAgentsAsync(listingRun(ctx), session);
  if (agents === null) return;
  const status = new Map(agents.map((agent) => [agent.label, agent.status]));
  for (const [workspace, id] of await readSessionIds(ctx)) claudeSessions.set(workspace, id);
  readoptCrashed(ctx, agents);
  // A run whose workspace a restart brought back under a new id is reached there; then a run left at a prompt is resumed in this pass, before the watch below could end it for having no outcome (A11-279).
  reseatMoved(ctx, agents);
  // Each step that may ask herdr is awaited only when it has something to ask, so a quiet pass takes no turn of the event loop that no test waits for (A11-282).
  const resumed = resumeAfterRestart(ctx, status);
  await watchRunning(ctx, status, resumed instanceof Promise ? await resumed : resumed);
  watchParked(ctx, status);
  rereadUnreadable(ctx);
  // A card parked on a plan refusal is checked again with this release's checks, before the unrouted-human-wait signal counts it (A11-487); awaited only when one is due.
  const resettling = resettleRefusedPlans(ctx);
  if (resettling !== null) await resettling;
  if (ctx.store.get().publish?.phase === "running") await watchPublish(ctx, status);
  if ((ctx.store.get().writers ?? []).some((run) => run.phase === "running")) await watchWriters(ctx, status);
}

/**
 * Claude session ids by workspace id. Keyed by WORKSPACE, not by agent name as `readAgentSessions` is: herdr names an agent only when its
 * `agent start` completes, and a start that a dialog held up past its wait never does (measured 2026-10-13, `name: null` on a running worker).
 */
async function readSessionIds(ctx: PoolContext): Promise<Map<string, string>> {
  const { settings } = ctx;
  try {
    const agents = JSON.parse(await listingRun(ctx)(["--session", settings.herdrSession, "agent", "list"]))?.result?.agents;
    if (!Array.isArray(agents)) return new Map();
    return new Map(agents.filter((a) => a?.workspace_id && a?.agent_session?.value).map((a) => [String(a.workspace_id), String(a.agent_session.value)]));
  } catch {
    return new Map();
  }
}

/**
 * A call to herdr that holds no loop (A11-282), saying herdr's own refusal on stderr when it fails, as the synchronous `herdrRun` did: a herdr that is down left its error in the journal on every pass, and the watch that
 * stops on it must not do so in silence. The refusal is still thrown, for the caller that reads it.
 */
const listingRun = (ctx: PoolContext) => (args: string[]): Promise<string> => ctx.herdrAsync(args, HERDR_READ_MS).catch((err: unknown) => {
  const said = String((err as Error)?.message ?? err).split("\n").slice(1).join(" ").trim() || String((err as Error)?.message ?? err).split("\n")[0];
  if (!GONE_ANSWERS.some((answer) => said.includes(answer))) process.stderr.write(`${said}\n`);
  throw err;
});

/**
 * Each parked run's status, from the same listing: one whose agent works again resumes, one that wrote a new outcome has ended again, and one
 * whose workspace is gone is unparked.
 */
function watchParked(ctx: PoolContext, status: ReadonlyMap<string, string>): void {
  const watched = new Set<string>();
  for (const entry of ctx.store.get().entries.filter(isParked)) {
    watchOneParked({ ctx, entry, status, watched });
  }
}

type WatchOneParkedPr = Readonly<{ ctx: PoolContext; entry: Entry; status: ReadonlyMap<string, string>; watched: Set<string>; }>;

function watchOneParked({ ctx, entry, status, watched }: WatchOneParkedPr): void {
  const { misses } = ctx;
  const { name } = runPlace(ctx, entry);
  if (watched.has(name)) return;
  watched.add(name);
  const seen = status.get(name);
  if (seen === undefined) {
    if (missedAgain(ctx, name)) {
      misses.delete(name);
      closeLeftWorkspace(ctx, entry);
      updateEach(ctx, runMembers(ctx, entry), unpark);
    }
    return;
  }
  misses.delete(name);
  const fresh = newOutcome(ctx, entry);
  if (seen === "working") {
    if (fresh === null) resume(ctx, entry);
    else markLive(ctx, entry);
  }
  else if (fresh !== null && stoppedWorking(seen)) {
    markLive(ctx, entry);
    settle(ctx, ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key) ?? entry, fresh);
  }
}

function rereadUnreadable(ctx: PoolContext): void {
  const { store } = ctx;
  const watched = new Set<string>();
  for (const entry of store.get().entries.filter(isUnreadable)) {
    // A batch's run is read once, through its first ticket, as watchParked reads it.
    const { name } = runPlace(ctx, entry);
    if (watched.has(name)) continue;
    watched.add(name);
    const fresh = newOutcome(ctx, entry);
    if (!endsUnreadable(fresh)) continue;
    settle(ctx, store.get().entries.find((e) => e.ticket.key === entry.ticket.key) ?? entry, fresh);
  }
}

/** A finished run that is not parked, whose outcome file the pool could not read (A11-118). */
const isUnreadable = (entry: Entry): boolean => entry.phase === "finished" && !isParked(entry) && entry.outcome?.kind === "needs-human" && entry.outcome.unreadable === true;

/**
 * Each new-ticket run's status, from the same listing as the ticket runs'. A running one ends once its outcome file is there and its agent is idle or
 * done, when its outcome is read and the tickets it filed are checked (`finishWriter`). A quick run ends failed when its agent stops without one. A grill run is
 * different: when its agent ends its turn with no outcome, the run is Waiting for the person, who answers in its terminal. It keeps its workspace, its
 * pane and its slot, and resumes when its agent works again. It fails only when its agent exits, or when nobody answers for too long (A11-129).
 */
async function watchWriters(ctx: PoolContext, status: ReadonlyMap<string, string>): Promise<void> {
  for (const listed of ctx.store.get().writers ?? []) await watchOneWriter(ctx, listed, status);
}

/**
 * One new-ticket run's watch, taken as the queue holds it now: a start dialog is answered without holding the loop (A11-282), an overdue or missed run
 * ends, and a working run is observed as resumed while the others end on their outcome, wait for the person, or end with no outcome.
 * @param ctx the pool
 * @param listed the run as the listing held it
 * @param status the listing's status by label
 */
async function watchOneWriter(ctx: PoolContext, listed: WriterRun, status: ReadonlyMap<string, string>): Promise<void> {
  const run = ctx.store.get().writers?.find((w) => w.id === listed.id);
  if (run?.phase !== "running") return;
  const place = writerPlace(ctx, run);
  const overdue = writerOverdue(run, ctx.now());
  if (overdue !== null) return endWriter(ctx, run, overdue);
  const seen = status.get(place.name);
  if (seen === undefined || seen === "unknown") return endIfWriterMissed(ctx, run, seen);
  if (await dialogAnswered(ctx, place, seen)) return;
  await settleWriterEnd(ctx, run, seen);
}

/**
 * How a new-ticket run's watch ends once its start dialog is answered: a working run is observed as resumed, an idle or done run ends on its outcome file,
 * a grill run waits for the person, and a run that stopped with no outcome ends.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param seen the pane's status as it was read
 */
async function settleWriterEnd(ctx: PoolContext, run: WriterRun, seen: string): Promise<void> {
  const place = writerPlace(ctx, run);
  if (seen === "working") {
    update(ctx, (queue) => writerResumed(observeWriter(queue, run.id), run.id, ctx.now()));
    return;
  }
  if (stoppedWorking(seen) && existsSync(join(place.dir, OUTCOME_FILE))) return finishWriterOutcome(ctx, run, place);
  if (run.mode === "grill" && stoppedWorking(seen)) update(ctx, (queue) => writerWaiting(queue, run.id, questionOnFile(place.dir), ctx.now()));
  if (stoppedWithoutOutcome(run, seen)) endWriter(ctx, run, "it stopped without writing an outcome");
}

/**
 * Why a new-ticket run is over its time, or null while it may run on. A quick run has {@link WRITER_LIMIT_MS} from its start. A grill run waiting for
 * the person has {@link WRITER_ANSWER_WAIT_MS} from when it began to wait; a grill run working has {@link WRITER_GRILL_LIMIT_MS} from its start or its
 * last answer. PURE.
 */
function writerOverdue(run: WriterRun, now: number): string | null {
  if (isCheckRun(run.mode)) {
    const limit = run.mode === "verify" ? VERIFIER_LIMIT_MS : MIGRATION_LIMIT_MS;
    return now - (run.startedAt ?? now) > limit ? `it did not finish within ${limit / 60_000} minutes` : null;
  }
  if (run.mode === "quick") {
    return now - (run.startedAt ?? now) > WRITER_LIMIT_MS ? `it did not finish within ${WRITER_LIMIT_MS / 60_000} minutes` : null;
  }
  if (run.waiting !== undefined) {
    return now - run.waiting.since > WRITER_ANSWER_WAIT_MS ? `nobody answered its question for ${WRITER_ANSWER_WAIT_MS / HOUR_MS} hours` : null;
  }
  return now - (run.startedAt ?? now) > WRITER_GRILL_LIMIT_MS ? `it did not finish within ${WRITER_GRILL_LIMIT_MS / 60_000} minutes` : null;
}

/**
 * The question a grill run's agent asked, from the file the stop hook writes beside its outcome, or the fixed line when the file says none it can read
 * (A11-129). Cut to the length a needs-human reason is, so the card shows what the agent wrote and no more.
 */
function questionOnFile(dir: string): string {
  try {
    const { question } = JSON.parse(readFileSync(join(dir, WAITING_FILE), "utf8")) as { question?: unknown };
    return typeof question === "string" && question.trim() !== "" ? question.trim().slice(0, QUESTION_CHARS) : WAITING_LINE;
  } catch {
    return WAITING_LINE;
  }
}

/** The publish run's status, from the same listing as the ticket runs': it ends once its outcome file is there and its agent is idle or done. */
async function watchPublish(ctx: PoolContext, status: ReadonlyMap<string, string>): Promise<void> {
  const { now, store } = ctx;
  const publish = store.get().publish;
  if (publish?.phase !== "running") return;
  const place = publishPlace(ctx, publish);
  // A publish run holds a slot, and no other can start while it is under way, so one that never ends must not hold them for ever.
  if (now() - (publish.startedAt ?? now()) > PUBLISH_LIMIT_MS) return endPublish(ctx, publish, { failure: `it did not finish within ${PUBLISH_LIMIT_MS / 60_000} minutes` });
  const seen = status.get(place.name);
  if (seen === undefined || seen === "unknown") return endIfPublishMissed(ctx, publish, seen);
  if (await dialogAnswered(ctx, place, seen)) return;
  await settlePublishEnd(ctx, { publish, place, seen });
}

/** The publish run's ending: the run as the queue holds it, where its files live, and its status. */
type PublishEnd = { publish: PublishRun; place: RunPlace; seen: string };

/**
 * The publish run's ending once its dialogs are answered: its work is observed, and it ends on its outcome file, or as stopped with none. The dialog was
 * answered without holding the loop (A11-282): the publish run may have ended meanwhile.
 * @param ctx the pool
 * @param end the publish run, where its files live, and its status
 * @param end.publish the publish run as the queue holds it
 * @param end.place where the publish run's files live
 * @param end.seen the pane's status as it was read
 */
async function settlePublishEnd(ctx: PoolContext, end: PublishEnd): Promise<void> {
  const { publish, place, seen } = end;
  if (ctx.store.get().publish?.phase !== "running") return;
  update(ctx, (queue) => observePublish(queue, seen));
  const outcomePath = join(place.dir, OUTCOME_FILE);
  const sawWorking = ctx.store.get().publish?.seenWorking === true;
  if (stoppedWorking(seen) && existsSync(outcomePath)) endPublish(ctx, publish, readPublishResult(ctx, readFileSync(outcomePath, "utf8"), place.dir));
  else if (publishStopped({ seen, sawWorking })) endPublish(ctx, publish, { failure: "it stopped without writing an outcome" });
}

/**
 * Queue the round that answers `lines` for the finished run of `entry`, over the pool `ctx`, and record what it answers; false when the run moved on while the findings were read, so that no block is marked as asked with no round queued.
 * `blocks` are the stale ones the board asks about itself and `reviewer` the lines its reviewer asks with; `checks`, `removals` and `readable` are what the pass read.
 */
export async function queueFeedbackRound(ctx: PoolContext, entry: Entry, { lines, blocks, reviewer, checks, removals, readable }: RoundToQueue): Promise<boolean> {
  const findings = await standingFindings(ctx, blockedByRound(entry, reviewer, blocks));
  if (finishedNow(ctx, entry) === undefined) {
    keepPassRecord(ctx, entry, { checks, removals });
    return false;
  }
  recordQueueAnswer(ctx, entry, removals.heads);
  if (blocks.length > 0) update(ctx, (queue) => recordBlockAsked(queue, entry.ticket.key, Object.fromEntries(blocks.map(({ url, head }) => [url, head]))));
  // A round that answers only checks which count toward no cap (A11-343) is not one of the board's own rounds, and a run that has used them goes to the planner and not to a person.
  update(ctx, (queue) => feedbackRound(queue, entry.ticket.key, lines.join("\n"), ctx.now(), checks.heads, { ...conflictAware(ctx, checksRoundOptions(checks, lines), { readable, lines }), findings }));
  return true;
}

/** The pull requests of `entry` whose block a round asks the worker to answer: those a line of the `reviewer` names, and those of the stale `blocks`. PURE. */
const blockedByRound = (entry: Entry, reviewer: readonly string[], blocks: readonly StaleBlock[]): string[] =>
  openPulls(entry).map(({ url }) => url).filter((url) => blocks.some((block) => block.url === url) || reviewer.some((line) => line.includes(`${url} at `)));

/** Route the stand-off the run holds now (A11-290), read afresh: the reviewer lines above may have just recorded it. Returns whether a round was queued. */
export function routeStandoff(ctx: PoolContext, key: string): boolean {
  const current = ctx.store.get().entries.find((each) => each.ticket.key === key);
  return current !== undefined && current.phase === "finished" && startStandoffRound(ctx, current);
}

/**
 * Record the head each pull request the watch read is at, and whether it is approved there (`pullHeads`, A11-153) with what the read said of its readiness to merge (A11-179): written only when it
 * changes, as the files are. A pull request that merged or closed since the board last asked the tracker keeps its record, so the run does not read "not read yet" for the minutes before the tracker says so.
 * A pull request the run has no outcome head for takes this head as its outcome head: the end of the run could not read it, or the run was stored before heads were recorded, and the first watch is the nearest
 * read to the end.
 */
export async function recordHeads(ctx: PoolContext, entry: Entry, readable: readonly { url: string; read: PullFeedback }[]): Promise<void> {
  const key = entry.ticket.key;
  followUpdatesFromMain(ctx, entry, readable);
  const reads = Object.fromEntries(readable.map(({ url, read }) => [url, read]));
  const marked = await markedHeads(rememberedHeadsOf(ctx, readable), reads, entry.pullHeads, ctx.now(), (repository) => mergeFlowOf(ctx, repository));
  const heads = stampedBlocks(withMergeableForBlocked(marked, entry), entry.pullHeads, ctx.now());
  if (JSON.stringify(heads) !== JSON.stringify(entry.pullHeads ?? {})) update(ctx, (queue) => recordPullHeads(queue, key, heads, ctx.now()));
  const open = readable.filter(({ read }) => read.state === "open");
  const unrecorded = Object.fromEntries(Object.entries(headCommitsOf(open)).filter(([url]) => entry.outcomeHeads?.[url] === undefined));
  if (Object.keys(unrecorded).length > 0) update(ctx, (queue) => recordOutcomeHeads(queue, key, unrecorded));
}

/** {@link pullHeadsOf} of `readable`, with what the reviewers of the pool `ctx` remember of each head: a carried approval, and a verdict refused over an earlier commit's block (HEY-250). */
function rememberedHeadsOf(ctx: PoolContext, readable: readonly { url: string; read: PullFeedback }[]): ReturnType<typeof pullHeadsOf> {
  const { carried, looks } = ctx.reviewerMemory;
  return pullHeadsOf(readable, (url, head) => carried.has(`${url}@${head}`), (url, head) => looks.get(`${url}@${head}`)?.refusedOver !== undefined);
}

/** How long what the board read of a repository's merge flow is believed (A11-291): the flow changes by a pull request and a setting, both slow, and the card needs the reason once a pull request has sat for a quarter of an hour. */
const MERGE_FLOW_TTL_MS = 10 * 60_000;

/** Whether `repository` can merge a pull request by itself, as the code host last said within {@link MERGE_FLOW_TTL_MS}, read now when it did not (A11-291). Undefined for a host that cannot be asked, and null for a repository it could not read: neither is "no flow". */
export async function mergeFlowOf(ctx: PoolContext, repository: string): Promise<MergeFlow | null | undefined> {
  const { codeHost, mergeFlows, now } = ctx;
  if (codeHost.readMergeFlow === undefined) return undefined;
  const known = mergeFlows.get(repository);
  if (known !== undefined && now() - known.at < MERGE_FLOW_TTL_MS) return known.flow;
  // A read that fails keeps what was last known, so a reason that depends on it does not flip, and rewrite the queue, with the host's weather; and a host that throws is no reading either (the contract says it does not).
  const flow = (await readFlowOrNull(codeHost, repository)) ?? known?.flow ?? null;
  mergeFlows.set(repository, { at: now(), flow });
  return flow;
}

/**
 * The board brought a pull request up to date with main (A11-215, the `updated` check record; A11-286, its merge of the base into a conflicting or behind one), and the watch now reads it at the head that push made: the run's outcome head moves with it, as it does for atomaut's own merge of a blocker's
 * branch (A11-153), because that push is no person's answer to a run that ended `needs-human`. An outcome head at another commit was moved by someone else, and stays.
 */
function followUpdatesFromMain(ctx: PoolContext, entry: Entry, readable: readonly { url: string; read: PullFeedback }[]): void {
  for (const { url, read } of readable) {
    const from = headUpdatedFromMain(ctx, entry, url);
    if (from === undefined || !movedFrom(from, read) || entry.outcomeHeads?.[url] !== from) continue;
    const to = read.head!;
    update(ctx, (queue) => moveOutcomeHeads(queue, entry.ticket.key, from, to));
  }
}

/** Whether an open pull request is read at a head other than `head`. PURE. */
const movedFrom = (head: string, read: PullFeedback): boolean => read.state === "open" && read.head !== null && read.head !== head;

/** A note the pool's looks at a run's pull requests put on it: how it is written from what was read of them, and how the queue records it. */
export type ReadNote = Readonly<{ noteOf: (entry: Entry, reads: PoolContext["pullReads"]) => string | null; record: (queue: Queue, noted: Noted) => Queue }>;

/** A decision the reviewer asks for (HEY-82). It is flagged ahead of the stale block: a block with a decision asked over it reads as the decision, not as nobody answering it. */
export const DECISION_NOTE: ReadNote = { noteOf: decisionNoteOf, record: recordDecisionVerdict };

/** A reviewer stopped on a dialog it cannot answer (A11-221): the card quotes the dialog's first line. */
export const DIALOG_NOTE: ReadNote = { noteOf: reviewerDialogNote, record: (queue, { key, note, now }) => recordReviewerDialog(queue, key, note, now) };
