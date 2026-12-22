/**
 * Split out of `src/ticket-mode/pool-settle.ts` so every part stays within 500 lines (max-lines burndown, module 31 declarations).,Moved: Ending, appendOutcomes, blockedPullsOf, close, commentOnce, completeOrComment, end, finishRun, headCommitsOf, keepsCarriedApproval, keepsEarlierBlock, noteStillWorking, pullFilesOf, pullHeadsOf, readPlanBack, recordPullsAtEnd, recordWrittenStep, recordedRound, replanRefused, reportedUnread, restoreAndLog, restoreWorkingState, roundEndsAt, settleCheckoutLost, settleCyclePlanner, settleFailed, settleLostPush, settlePullSettled, settleReviewDone, stampPlan, whileHolding. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readEach } from "./pool-reads.ts";
import {
  clearMove, type Entry, replace, retry, type Outcome, type Queue, type WorkingOutcome,
} from "./queue/queue-entries-and-outcomes.ts";
import { type PlannedAgainst } from "./queue/queue-ticket-text.ts";
import { join } from "node:path";
import {
  forgetRun, log, messageOf, runMembers, runPlace, sameRun, update, updateEach,
} from "./pool-state.ts";
import { OUTCOME_FILE } from "./worker-files.ts";
import {
  copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync,
} from "node:fs";
import { basename } from "node:path";
import { type PlanStamp, stampedPlan, urlsNamedIn } from "./plan-stamp.ts";
import { type TicketRead } from "./ticket-read.ts";
import { finish, noteWorking, park, recordPullFiles, unpark } from "./queue/queue-transitions.ts";
import { doneComment, outcomeWritten, PLAN_FILE_BYTES } from "./pool-outcome.ts";
import { writtenStep } from "./outcome.ts";
import { logEvent, logHas, shortReason } from "./queue/run-log.ts";
import { recordCurrentStep } from "./queue/queue-run-detail.ts";
import { recordOutcomeBlocks, recordOutcomeHeads } from "./queue/queue-pull-heads.ts";
import { clearPartial } from "./queue/queue-next-step.ts";
import { ticketDir } from "./ticket-paths.ts";
import { closeWorkspaceLater } from "./pool-close.ts";
import { copyRefusedPlan } from "./pool-replan-once.ts";
import {
  CONCLUDED, HANDED_BACK, RESULT_KINDS, pullsOf, type PullHead,
} from "./board-view/view-types-and-filters.ts";
import { findTranscript } from "./pool-transcripts.ts";
import { readTurns } from "./outcomes/round-tokens.ts";
import { type RoundEnd, roundEndsOf } from "./outcomes/round-end.ts";
import type { OutcomeRun } from "./outcomes/outcome-record.ts";
import { appendOutcomeSaying } from "./outcomes/append-record.ts";
import { isParked } from "./board-view/pull-status-and-notes.ts";
import { HERDR_CALL_MS, herdrRefusal } from "./pool-herdr.ts";
import { reroute } from "./queue/queue-reroute.ts";
import { mergedPullOf, openPullOf } from "./repo-holds/merged-pull.ts";
import {
  checkoutsOf, checkPush, claimsLostPush, isPullQueuedRefusal, isWorkersOwnRun,
  pullSettledPrompt, reasonWithGitError, wakeWith, wakeWorker, type PullSettled,
} from "./pool-push-check.ts";
import { recordPushCheck } from "./repo-holds/push-hold.ts";
import { type PoolContext } from "./pool-context.ts";
import { readFeedbackOf } from "./read-feedback.ts";
import { recordCycleDecision, settleCycleRound } from "./pool-cycle.ts";
import { planFiles as downloadPlanFiles } from "./pool-ticket-text.ts";
import type { PullFeedback } from "../plugins/contracts/code-host.ts";
import type { PullState } from "./source.ts";
import { reviewAtHead, settleStep } from "./pr-state-machine.ts";

/**
 * Settles the checkouts an `outcome` on the pool `ctx` lost its push with, for the run `entry`, and says whether the run ended here.
 */
export function settleCheckoutLost(ctx: PoolContext, entry: Entry, outcome: Outcome): boolean {
  const checkouts = claimsLostPush(outcome) && isWorkersOwnRun(ctx, entry) ? checkoutsOf(ctx, entry) : [];
  if (claimsLostPush(outcome) && checkouts.length > 0) { void settleLostPush(ctx, entry, outcome, checkouts).catch(settleFailed(entry)); return true; }
  return false;
}

/**
 * A run's agent wrote `working`: its reason, and the job or declared events and time it waits on, become the run's latest note, for every ticket in the run, and the run carries on. The file's own
 * time says whether it is newer than the note recorded, so reading the same file on every tick changes nothing.
 */
export function noteStillWorking(ctx: PoolContext, entry: Entry, { reason, waitingOn, waits, until }: WorkingOutcome): void {
  const { attachRetries, now, writeRetries } = ctx;
  // The agent is working again, so a plan attach or a result write waiting to be tried again belongs to an outcome it has replaced: its next outcome is written afresh, and the stall watch reads the run as it does any other.
  attachRetries.delete(runPlace(ctx, entry).name);
  writeRetries.delete(runPlace(ctx, entry).name);
  const path = join(runPlace(ctx, entry).dir, OUTCOME_FILE);
  const at = existsSync(path) ? statSync(path).mtimeMs : now();
  updateEach(ctx, runMembers(ctx, entry), (queue, member) => noteWorking(queue, member, reason, at, now(), { waitingOn, waits, until }));
}

/**
 * Record the plan step a live run's worker wrote as `currentStep` in its outcome file (A11-219), as written, without settling anything: it is read while the agent works and again when its outcome is settled. A file
 * the run was marked stale on is an earlier run's and says nothing of this one. Reading the same file again changes nothing.
 */
export function recordWrittenStep(ctx: PoolContext, entry: Entry): void {
  const { dir } = runPlace(ctx, entry);
  const path = join(dir, OUTCOME_FILE);
  try {
    if (!outcomeWritten(dir)) return;
    const step = writtenStep(readFileSync(path, "utf8"));
    if (step !== null) update(ctx, (queue) => recordCurrentStep(queue, entry.ticket.key, step));
  } catch {
    // A file that cannot be read says no step; the watch reads it for the run's end as it always did, and must not stop the pass for a step.
  }
}

/** Runs `work` while the run holds its place in `attaching`, so a tick that sees the same outcome file meanwhile does not start it twice. Does nothing when the run is held already. */
export async function whileHolding(ctx: PoolContext, entry: Entry, work: () => Promise<void>): Promise<void> {
  const { attaching } = ctx;
  const { name } = runPlace(ctx, entry);
  if (attaching.has(name)) return;
  attaching.add(name);
  try {
    await work();
  } finally {
    attaching.delete(name);
  }
}

/**
 * The planner's round for a wait cycle ended `planned` (A11-497): its decision is read, and its round ends as a planning run's does, with its workspace closed and its record written; the run it replaced goes back on the queue with the
 * blocker relation the planner broke. A decision that cannot be taken ends the round with the reason: the board shows it as a failure, as it does the round cap's, and a Retry puts back the run it replaced.
 */
export function settleCyclePlanner(ctx: PoolContext, entry: Entry): void {
  const settled = settleCycleRound(ctx, entry);
  if ("refused" in settled) return end(ctx, entry, { kind: "needs-human", reason: `the planner's round for a wait cycle: ${settled.refused}` });
  const ends = roundEndsAt(ctx, entry, [entry], () => "planned");
  if (entry.workspace) closeWorkspaceLater(ctx, entry.workspace);
  forgetRun(ctx, runPlace(ctx, entry).name);
  appendOutcomes(ctx, ends);
  recordCycleDecision(ctx, entry.ticket.key, settled.decided).catch(settleFailed(entry));
}

/** The plan as the tracker holds it, downloaded again into the folder the reviewer's brief reads it from. A download that fails leaves the planner's own files there instead, which are what was attached. */
export async function readPlanBack(ctx: PoolContext, entry: Entry, planDir: string): Promise<void> {
  const key = entry.ticket.key;
  try {
    const fresh = await ctx.source.read(key);
    await downloadPlanFiles(ctx, fresh ?? entry.ticket);
  } catch (err) {
    log(`${key}: the amended plan could not be downloaded again (${messageOf(err)}); the reviewer reads the files the planner wrote`);
    const pathsDir = join(ticketDir(ctx.settings, key), "paths");
    mkdirSync(pathsDir, { recursive: true });
    for (const name of readdirSync(planDir)) copyFileSync(join(planDir, name), join(pathsDir, name));
  }
}

/**
 * A worker handed back on lost push access (A11-346): the board pushes the run's branch itself before a person is asked. A push that works is logged and the worker is woken with "access is fine", so no card is raised; one that fails twice keeps the
 * card, with git's error after the worker's reason and in the log. A worker that herdr cannot reach is not told, and the card stands. Nothing is done while the run's last check is still under way.
 */
async function settleLostPush(ctx: PoolContext, entry: Entry, outcome: Extract<Outcome, { kind: "needs-human" }>, checkouts: readonly string[]): Promise<void> {
  const { attaching, now } = ctx;
  const key = entry.ticket.key;
  const { name } = runPlace(ctx, entry);
  if (attaching.has(name)) return;
  // A worker told once that access is fine, or that its pull request is queued or merged, and still handing back on it has more than a push to say: its card stands, so the board does not wake it again and again.
  if (logHas(ctx.store.get(), key, (event) => event.kind === "push-check" && event.step !== "failed")) return end(ctx, entry, outcome);
  attaching.add(name);
  try {
    const merged = mergedPullOf(ctx.store.get(), entry);
    if (merged !== undefined) return await settlePullSettled(ctx, entry, { outcome, state: "merged", url: merged });
    const checked = await checkPush(ctx, entry, checkouts);
    if (!sameRun(ctx, entry)) return;
    if ("unchecked" in checked) return end(ctx, entry, outcome);
    if (!checked.ok && isPullQueuedRefusal(checked.error)) return await settlePullSettled(ctx, entry, { outcome, state: "queued", url: openPullOf(entry) });
    const woken = checked.ok && await wakeWorker(ctx, entry, checked.repos);
    if (!sameRun(ctx, entry)) return;
    const logged = checked.ok
      ? { kind: "push-check" as const, step: woken ? "passed" as const : "failed" as const, detail: woken ? checked.repos.join(", ") : `the push of ${checked.repos.join(", ")} worked, but herdr would not take the worker the message` }
      : { kind: "push-check" as const, step: "failed" as const, detail: checked.error };
    update(ctx, (queue) => logEvent(queue, key, now(), logged));
    recordPushCheck(ctx, key, checked);
    if (woken) return log(`${key}: the board's push worked, so the worker is told access is fine and no card is raised`);
    end(ctx, entry, checked.ok ? outcome : { ...outcome, reason: reasonWithGitError(outcome.reason, checked.error) });
  } finally {
    attaching.delete(name);
  }
}

/**
 * A lost-push claim whose pull request is in the merge queue or has merged (HEY-188): no hold is recorded, `push-check` logs `pull-queued` or `pull-merged` with the pull request's address, and the worker is told to finish or refile from main. A worker herdr
 * cannot reach ends as it handed back, its reason saying the repository is not held.
 * @param ctx the pool
 * @param entry the run that handed back
 * @param settling the hand-back, whether its pull request is in the merge queue or has merged, and the pull request's address when the board knows it
 */
async function settlePullSettled(ctx: PoolContext, entry: Entry, settling: Readonly<{ outcome: Extract<Outcome, { kind: "needs-human" }>; state: PullSettled; url: string | undefined }>): Promise<void> {
  const { outcome, state, url } = settling;
  const { key, branch } = entry.ticket;
  const woken = await wakeWith(ctx, entry, pullSettledPrompt(state, url, { key, branch }));
  if (!sameRun(ctx, entry)) return;
  update(ctx, (queue) => logEvent(queue, key, ctx.now(), { kind: "push-check", step: state === "queued" ? "pull-queued" : "pull-merged", detail: url ?? "" }));
  const pull = url === undefined ? "its pull request" : url;
  if (woken) return log(`${key}: the push was refused because ${pull} ${state === "queued" ? "is in the merge queue" : "has merged"}; no repository is held, and the worker is told`);
  end(ctx, entry, { ...outcome, reason: `${outcome.reason}\n\nThe board found ${pull} ${state === "queued" ? "in the merge queue" : "merged"}: that is why the push was refused, it is not lost access, and the repository is not held.` });
}

/**
 * Post `text` on the run's ticket. After a try that failed, the comment may already be there (a response lost after the tracker took it): on a retry it is posted only when the ticket's comments, read in full, do not hold it, so it is never
 * posted twice. A tracker that cannot read comments, or reads only some, gets it again rather than lose it.
 */
export async function commentOnce(ctx: PoolContext, entry: Entry, text: string): Promise<void> {
  const { source, writeRetries } = ctx;
  const key = entry.ticket.key;
  if (writeRetries.has(runPlace(ctx, entry).name) && source.readComments !== undefined) {
    const read = await source.readComments(key);
    if (read.complete && read.comments.some(({ body }) => body === text)) return;
  }
  await source.comment!(key, text);
}

/**
 * The tracker's completion of the ticket with the worker's reason and evidence. After a try that failed, the ticket may already have moved (the tracker moves it first and then comments, and a response may be lost after either), and `complete`
 * leaves a finished ticket and its comment alone: so the evidence is posted as a comment here, and never lost. Null once the ticket is completed, else the tracker's note (A11-304).
 */
export async function completeOrComment(ctx: PoolContext, entry: Entry, outcome: Extract<Outcome, { kind: "done" }>): Promise<string | null> {
  const { source, writeRetries } = ctx;
  const key = entry.ticket.key;
  const comment = doneComment(outcome);
  const retrying = writeRetries.has(runPlace(ctx, entry).name);
  if (retrying && source.comment !== undefined && (await source.read(key))?.statusType === "completed") {
    await source.comment(key, comment);
    return null;
  }
  return source.complete!(key, comment);
}

/**
 * Settle a review round's `done` by its pull requests as the tracker reads them (A11-173). With every one merged or closed and one merged, the ticket is completed now: the pull requests'
 * states are returned, to be recorded once the run ends. With one still open the round ends as its ordinary `reviewed` result and the ticket completes when they merge, and the run's
 * declaration goes, since the worker has said nothing remains to build. With all closed unmerged nothing was built, and a person is asked. Returns null, the run ended, when it does not
 * complete, and also when the run was stopped meanwhile.
 */
export async function settleReviewDone(ctx: PoolContext, entry: Entry, outcome: Extract<Outcome, { kind: "done" }>): Promise<Readonly<Record<string, PullState>> | null> {
  const key = entry.ticket.key;
  const states = (await ctx.source.pullStates?.([key]))?.get(key) ?? {};
  if (!sameRun(ctx, entry)) return null;
  const step = settleStep(entry, states);
  if (step.do === "complete") return states;
  if (step.do === "ask") end(ctx, entry, { kind: "needs-human", reason: `the worker wrote done in a review round, but ${step.reason}: ${outcome.reason}` });
  else {
    end(ctx, entry, { kind: "reviewed", prs: entry.review ?? [] });
    update(ctx, (queue) => clearPartial(queue, key));
  }
  return null;
}

/** The handler for a settle step that failed outside its own checks: said on the board's log, and the next pass finds the run as it was. */
export const settleFailed = (entry: Entry) => (err: unknown): void => log(`${entry.batch ?? entry.ticket.key}: ${messageOf(err)}`);

/**
 * Stamp the plan a planning run wrote with the text of the ticket it was briefed with (A11-167, ADR 0005): the file that matches the host file's `tickets.plan` gets a `## Planned against` section before its
 * `## Paths`. The board writes it, so the hash is the planning run's own read and not an agent's copy. Returns the stamp, for the run to keep. A run with no recorded read (one started before this) or a
 * machine with no plan pattern stamps nothing, and such a plan is never read as stale.
 */
export function stampPlan(ctx: PoolContext, files: readonly string[], read: TicketRead | undefined): PlannedAgainst | null {
  const { settings } = ctx;
  if (settings.plan === null || read === undefined) return null;
  const pattern = new RegExp(settings.plan);
  const plan = files.find((file) => pattern.test(basename(file)));
  if (plan === undefined) return null;
  const stamp: PlanStamp = { updatedAt: read.updatedAt, hash: read.hash, files: files.map((file) => basename(file)), description: read.description };
  const text = stampedPlan(readFileSync(plan, "utf8"), stamp);
  // A plan the stamp would push past the size every reader skips beyond stays as it is, unstamped: it is never read as stale, rather than unreadable for its paths.
  if (Buffer.byteLength(text) > PLAN_FILE_BYTES) return null;
  writeFileSync(plan, text);
  return { ...stamp, named: urlsNamedIn(text) };
}

/**
 * Queue a fresh planning run of the parked card `entry`'s ticket, whose plan the board refuses for a reason the planner can fix (A11-487): its plan files are copied for the planner, who is briefed with `refusal`, and a
 * workspace the card still holds is closed, since its planner finished long ago and a fresh one reads the same plan and the same words. The fresh run carries `release`, so a card it parks on again in this release stays as
 * it is: a pane that never takes a prompt gets one fresh planner per release, never one per pass.
 */
export function replanRefused(ctx: PoolContext, entry: Entry, refusal: string, release: string): void {
  const key = entry.ticket.key;
  const copies = copyRefusedPlan(ctx, key);
  if (entry.workspace !== undefined) closeWorkspaceLater(ctx, entry.workspace);
  forgetRun(ctx, runPlace(ctx, entry).name);
  update(ctx, (queue) => replace(retry(unpark(queue, key), key, ctx.now(), "replan"), key, (each) => ({ ...each, previousPlan: copies, planRefused: refusal, resettledOn: release })));
  log(`${key}'s parked plan is refused for a reason its planner can fix (${refusal}), so a fresh planning run is queued with the refusal in its brief`);
  ctx.wake.run();
}

/**
 * Record how a run ended, for every ticket in it. One that hands its tickets back keeps its workspace (parked); any other has its workspace
 * closed, a `checked` or `done` one included ({@link CONCLUDED}): nobody answers a run that found nothing to do, so its finished agent is not left open.
 */
export const end = (ctx: PoolContext, entry: Entry, outcome: Outcome): void => finishRun(ctx, entry, { outcome });

/** How a run ended, and, for a `wrong-repo` the board acts on, the repository it moves the run to (A11-355). */
type Ending = Readonly<{ outcome: Outcome; movedTo?: string }>;

/** {@link end}, or the end of a run the board moves to the repository its worker named, which is queued again at once and so parks nowhere. */
export function finishRun(ctx: PoolContext, entry: Entry, { outcome, movedTo }: Ending): void {
  const { claudeSessions, now } = ctx;
  // A concluded run never parks, whatever else a later change hands back: nobody would answer its agent.
  const parks = movedTo === undefined && entry.workspace !== undefined && HANDED_BACK.has(outcome.kind) && !CONCLUDED.has(outcome.kind);
  if (entry.workspace && !parks) closeWorkspaceLater(ctx, entry.workspace);
  const id = entry.workspace === undefined ? undefined : claudeSessions.get(entry.workspace);
  const { name } = runPlace(ctx, entry);
  const record = id === undefined ? {} : { session: id };
  const members = runMembers(ctx, entry);
  const ends = roundEndsAt(ctx, entry, members, () => outcome.kind, "prs" in outcome ? (outcome.prs ?? []).map(({ url }) => url) : []);
  // A batch's run spent its tokens once: each ticket carries its share of them (`batchShare`), so they add up to the run's and none is counted twice.
  updateEach(ctx, members, (queue, key) => {
    const recorded = { ...record, ...recordedRound(ends, key) };
    // Reported before the run's end is logged, so the end stays the newest event its Timeline words (a canceled ticket's, a hand-back's).
    const reported = reportedUnread(queue, ends, key, now());
    return movedTo === undefined ? (parks ? park : finish)(reported, key, outcome, now(), recorded) : reroute(reported, key, { outcome, repo: movedTo }, now(), recorded);
  });
  appendOutcomes(ctx, ends);
  if (movedTo !== undefined) ctx.wake.run();
  // Not waited for (A11-356): the code host answers a promise. Until it has, the run is finished with its files unrecorded, which is the state a read that failed leaves, and `overlapWait` holds its repository in it.
  void recordPullsAtEnd(ctx, entry, outcome).catch((err: unknown) => log(`${entry.ticket.key}: the files and heads of its pull requests could not be read (${messageOf(err)}), so its repository is held until the next watch reads them`));
  // A run that is not handed back gives its ticket back now. A parked one keeps it In Progress while a person may answer it.
  if (!HANDED_BACK.has(outcome.kind)) for (const member of runMembers(ctx, entry)) void restoreAndLog(ctx, member.ticket.key);
  forgetRun(ctx, name);
}

/**
 * What the end of this round records for each ticket of the run (A11-430): its transcript is read once, by the session herdr reported for its workspace. A run that never had an agent has no round to
 * record, and none is.
 */
export function roundEndsAt(ctx: PoolContext, entry: Entry, members: readonly Entry[], outcomeOf: (key: string) => string, pulls: readonly string[] = []): Map<string, RoundEnd> {
  if (entry.workspace === undefined) return new Map();
  const id = ctx.claudeSessions.get(entry.workspace);
  const read = id === undefined ? { unreadable: `herdr reported no Claude session for its workspace ${entry.workspace}` } : readTurns(findTranscript(ctx.transcripts, id));
  return roundEndsOf({ members, watched: entry, read, outcomeOf, pulls, ...(id === undefined ? {} : { session: id }), now: ctx.now() });
}

/** The run of `key` with this round added, for the queue: its tokens and its outcome record so far (A11-430). Nothing when the round recorded nothing. PURE. */
export const recordedRound = (ends: ReadonlyMap<string, RoundEnd>, key: string): Readonly<{ outcomeRun?: OutcomeRun; tokens?: Entry["tokens"] }> => {
  const roundEnd = ends.get(key);
  return roundEnd === undefined ? {} : { outcomeRun: roundEnd.outcomeRun, ...(roundEnd.tokens === undefined ? {} : { tokens: roundEnd.tokens }) };
};

/** `queue` with the board's report on `key`'s run when its round's transcript could not be read, so no outcome record was written (A11-430). PURE. */
export function reportedUnread(queue: Queue, ends: ReadonlyMap<string, RoundEnd>, key: string, at: number): Queue {
  const roundEnd = ends.get(key);
  return roundEnd !== undefined && "unread" in roundEnd ? logEvent(queue, key, at, { kind: "outcome-unread", reason: shortReason(roundEnd.unread) ?? roundEnd.unread }) : queue;
}

/**
 * Append each record the round's end made to the outcome log, and say on the board's log each round that made none, because its transcript could not be read. A log that cannot be written is said
 * there too: the run's end, which the queue already holds, is not undone for it.
 */
export function appendOutcomes(ctx: PoolContext, ends: ReadonlyMap<string, RoundEnd>): void {
  for (const [key, roundEnd] of ends) {
    if ("unread" in roundEnd) log(`${key}: no outcome record was written for this round, because its tokens could not be read: ${roundEnd.unread}`);
    else appendOutcomeSaying(ctx.settings.stateDir, roundEnd.record);
  }
}

/**
 * A run that ends with a pull request open is footprinted at once (A11-125): the files of its open pull requests are read as the watch reads them and
 * recorded, so a queued run that shares one with it waits from now, not from the next watch. The reads answer a promise (A11-356), so a start pass can fall between the run ending and its files being recorded: that is the state of a read that
 * failed, in which nothing is recorded and the run holds its repository until a watch records the files (`overlapWait`), so the pass starts nothing that shares one with it. The same read records the head each open pull request is at as the run ends (`outcomeHeads`), which is what a
 * later push answers (A11-153), and, for a run that ends `needs-human`, which of them were changes requested (`outcomeBlocks`, A11-258). That is for a draft or ready pull request, and for a run that ends `needs-human`, which has no result: its pull requests are the
 * round's it continued. Only a draft or ready pull request's files are recorded, as before.
 */
async function recordPullsAtEnd(ctx: PoolContext, entry: Entry, outcome: Outcome): Promise<void> {
  const { codeHost, ownLogin } = ctx;
  const key = entry.ticket.key;
  const isDraftOrReady = outcome.kind === "draft-pr" || outcome.kind === "ready-pr";
  // Only a run that is asking (`needs-human`) is answered by a push, so no other kind pays for a read of its pull requests.
  const pulls = isDraftOrReady || outcome.kind === "needs-human" ? pullsOf({ outcome, review: entry.review, opened: entry.opened }) : [];
  if (pulls.length === 0) return;
  ownLogin.value ??= await codeHost.readOwnLogin();
  const self = ownLogin.value;
  if (self === null) return;
  // What is recorded is the head and files the run ended with, compared with the pull request later: read afresh, not as the sweep read them (A11-365).
  for (const { url } of pulls) codeHost.refreshPull?.(url);
  const reads = await readEach(pulls, async ({ url }) => ({ url, read: await readFeedbackOf(ctx, url, self) }));
  const readable = reads.filter((pull): pull is { url: string; read: PullFeedback } => pull.read !== null);
  if (readable.length < reads.length) {
    log(`${key}: the files and heads of its pull requests could not be read, so its repository is held until the next watch reads them`);
    return;
  }
  // The reads took time: a run that was dismissed, or handed another round, meanwhile is not recorded over from what was read before.
  const latest = ctx.store.get().entries.find((each) => each.ticket.key === key);
  if (latest?.phase !== "finished") return;
  const open = readable.filter(({ read }) => read.state === "open");
  const blocked = outcome.kind === "needs-human" ? blockedPullsOf(open) : {};
  update(ctx, (queue) => recordOutcomeBlocks(recordOutcomeHeads(isDraftOrReady ? recordPullFiles(queue, key, pullFilesOf(open)) : queue, key, headCommitsOf(open)), key, blocked));
}

/** The commit each open pull request is at, by URL, from the reads of them (A11-153): {@link pullHeadsOf} without the approval. */
export function headCommitsOf(open: readonly { url: string; read: PullFeedback }[]): Readonly<Record<string, string>> {
  return Object.fromEntries(Object.entries(pullHeadsOf(open)).map(([url, { head }]) => [url, head]));
}

/** The open pull requests that read `changes-requested` at their head, by URL with that head, from the reads of them (A11-258): what a `needs-human` run ended on, for {@link pullHeadsOf}'s `review`. */
export function blockedPullsOf(open: readonly { url: string; read: PullFeedback }[]): Readonly<Record<string, string>> {
  return Object.fromEntries(Object.entries(pullHeadsOf(open)).filter(([, { review }]) => review === "changes-requested").map(([url, { head }]) => [url, head]));
}

/**
 * The head of each of the `open` pull requests that has one, with whether a reviewer approved it there, by URL, from the reads of them (A11-153), and what the read said of its readiness to merge at that head
 * (A11-179: its review, its red required checks and its required checks still running, each left out when the code host did not say), and the branch it conflicts with while it conflicts (A11-293). One that GitHub gave no head for is left out: nothing can be
 * compared with it. A head `carried` names, whose approval the board carried from an equal patch (A11-482), reads approved while GitHub's decision still counts it.
 * A head `refusedOver` names, whose reviewer's verdict the door refused over the block of an earlier commit (HEY-250), reads changes requested while GitHub's decision still says so and no verdict is at the head.
 */
export function pullHeadsOf(open: readonly { url: string; read: PullFeedback }[], carried: (url: string, head: string) => boolean = () => false, refusedOver: (url: string, head: string) => boolean = () => false): Readonly<Record<string, PullHead>> {
  return Object.fromEntries(open.flatMap(({ url, read }) => {
    if (read.head === null) return [];
    const carries = carried(url, read.head) && keepsCarriedApproval(read);
    const uncarried = refusedOver(url, read.head) && keepsEarlierBlock(read) ? "changes-requested" : reviewAtHead(read);
    const review = carries ? "approved" : uncarried;
    const comment = read.commentReviewAtHead;
    return [[url, { head: read.head, approved: read.approvedAtHead || carries, ...(review === undefined ? {} : { review }), ...(comment === null || comment === undefined ? {} : { commentReview: { author: comment.author, at: comment.at } }), red: read.failing,
      ...(read.pendingRequired === undefined ? {} : { pending: read.pendingRequired }), mergeable: read.mergeable, ...(read.state === "open" && read.conflicting ? { conflict: { base: read.base } } : {}) }]];
  }));
}

/**
 * Whether a head the reviewer's approval was carried to (A11-482, `reviewerMemory.carried`) reads as approved: it has no verdict of its own, and GitHub's review decision still counts the approval (approved, or none required). A decision that
 * asks for a review again (a ruleset that dismisses stale approvals) or for changes is GitHub's, and the head is not approved whatever the board recorded. PURE.
 */
const keepsCarriedApproval = (read: PullFeedback): boolean => read.verdictAtHead === null && (read.reviewDecision === "approved" || read.reviewDecision === null);

/** Whether a head whose verdict was refused over an earlier commit's block (HEY-250) is still blocked as GitHub's `read` of it says: its decision asks for changes, and no verdict is at the head. PURE. */
const keepsEarlierBlock = (read: PullFeedback): boolean => read.verdictAtHead === null && read.reviewDecision === "changes-requested";

/**
 * The files each open pull request changes, by URL, from the reads of them: a list GitHub cut short ends with an empty name, so only the files listed
 * hold (`footprintOf`). The watch and the end of a run both record it this way, so a run holds the same files either way (A11-125).
 */
export function pullFilesOf(open: readonly { url: string; read: PullFeedback }[]): Readonly<Record<string, readonly string[]>> {
  return Object.fromEntries(open.map(({ url, read }) => [url, read.filesComplete ? read.files : [...read.files, ""]]));
}

/** {@link restoreWorkingState}, with a refusal written to the board's log: a caller that nothing waits on, and the next pass tries again. */
export const restoreAndLog = (ctx: PoolContext, key: string): Promise<void> => restoreWorkingState(ctx, key).catch((err) => log(messageOf(err)));

/**
 * Put a ticket the board moved back in the state it came from, for a run that ended without a pull request. Only while the ticket is still in
 * the state the board moved it to: a person who has moved it since is left to it. Either way the record goes, once the tracker has answered.
 * Waits for the move that recorded it, which may still be on its way to the tracker. Throws, with the tracker's reason, when the tracker refuses,
 * and keeps the record, so the next pass tries again.
 */
export async function restoreWorkingState(ctx: PoolContext, key: string): Promise<void> {
  const { pendingMoves, source, store } = ctx;
  await pendingMoves.get(key);
  const entry = store.get().entries.find((e) => e.ticket.key === key);
  // A run that opened a pull request is never put back: the tracker's own integration takes its ticket from there. Nor is a review round, nor a
  // `done` run, whose ticket the board completed.
  const needsNoRecord = entry?.movedFrom === undefined || entry.review !== undefined || RESULT_KINDS.has(entry.outcome?.kind ?? "") || entry.outcome?.kind === "done";
  if (needsNoRecord) return;
  const restore = source.restoreState?.bind(source);
  if (restore !== undefined) {
    let note: string | null;
    try { note = await restore(key, entry.movedFrom); }
    catch (err) { throw new Error(`${key} could not be put back to ${entry.movedFrom.from}: ${messageOf(err)}`); }
    if (note !== null) log(note);
  }
  update(ctx, (queue) => clearMove(queue, key));
}

/** Close a parked run's workspace. Its outcome and its worktrees stay. Throws with herdr's reason when herdr refuses, so the run stays parked. */
export async function close(ctx: PoolContext, key: string): Promise<void> {
  const { herdrCall, misses, settings, store } = ctx;
  const entry = store.get().entries.find((e) => e.ticket.key === key && isParked(e));
  if (entry?.workspace === undefined) return;
  try {
    // Asked without holding the loop (A11-282): a close takes 250 ms to 1 s, and the board thread answers every write meanwhile.
    await herdrCall(["--session", settings.herdrSession, "workspace", "close", entry.workspace], HERDR_CALL_MS);
  } catch (err) {
    // A close asked beside this one (a double click, the watch unparking a run whose agent is gone) may have closed the workspace and unparked the run while herdr answered: there is nothing left to refuse.
    if (!store.get().entries.some((e) => e.ticket.key === key && isParked(e))) return;
    throw new Error(`herdr could not close ${key}'s workspace (${herdrRefusal(err)})`);
  }
  // The run is read again once herdr has closed the workspace: a person may have dismissed or retried it meanwhile.
  const parked = store.get().entries.find((e) => e.ticket.key === key && isParked(e));
  if (parked === undefined) return;
  misses.delete(runPlace(ctx, parked).name);
  updateEach(ctx, runMembers(ctx, parked), unpark);
}
