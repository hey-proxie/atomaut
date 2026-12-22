/**
 * Split out of `src/ticket-mode/pool-watch.ts` so every part stays within 500 lines (max-lines burndown, module 50 declarations).,Moved: BACKGROUND_GONE_PROMPT, HERDR_READ_MS, RoundToQueue, RunDialogs, RunFinish, RunPass, RunPause, RunSettle, RunWatch, SentWake, StallNotes, WRITER_ANSWER_WAIT_MS, WRITER_GRILL_LIMIT_MS, answerReadPulls, answerRunDialogs, conflictAware, endMissingRun, endWithNoOutcome, endsUnreadable, finishRunWatch, flagHandedBack, flagStaleBlock, headUpdatedFromMain, isNewWake, markLive, observeRunWork, oneItem, paneBackground, pauseRunForHold, promptBackgroundGone, readPublishResult, recordRunRepos, recordWake, rerunCancelledGates, resume, runBackground, sayPartialFiles, sayStallNotes, settleRunOutcome, startsAnotherRound, stillRunning, wakeEvent, wakeLine, wakeWaitOf, wakeWorker, watchListedRun, watchOneRun, watchRunning, watchStall, withMergeableForBlocked. The reasoning each declaration carries moved with it.
 */
// @ts-check

import {
  log, missedAgain, runMembers, runPlace, sameRun, update, updateEach,
} from "./pool-state.ts";
import { end, recordWrittenStep, settle, isRoundBeingChecked } from "./pool-settle.ts";
import { worktreesIn } from "./pool-paths.ts";
import { markResumed, observe, recordRepos, watchWorking } from "./queue/queue-transitions.ts";
import { answerStartDialog } from "./pool-start.ts";
import { logUnreadBlock } from "./pool-blocked-read.ts";
import { declineSafetyPrompt, readPane, retellDeclined, type PaneRead } from "./pool-decline.ts";
import { trustDefectLine } from "./trust-defect.ts";
import { dialogGone, restartOnDialog } from "./pool-dialog-restart.ts";
import type { PanePrompt } from "./safety-prompt.ts";
import { join } from "node:path";
import { OUTCOME_FILE, STOP_COUNT_FILE } from "./worker-files.ts";
import { readFileSync, rmSync } from "node:fs";
import { rerunCancelledGate } from "./pool-cancelled-gate.ts";
import { markOutcomeStale, outcomeWritten, parseOutcome, publishResult } from "./pool-outcome.ts";
import { isWatched, mergesBase } from "./board-view/pull-status-and-notes.ts";
import {
  type Background, type Entry, type Queue, replace, type WorkingNote, type WrittenOutcome,
} from "./queue/queue-entries-and-outcomes.ts";
import { deadlineOf, wakeRefused } from "./wait-on/wait-note.ts";
import { wakePrompt } from "./wait-on/wait-prompt.ts";
import { sendToAgentAsync, watchIdle } from "./pool-resume.ts";
import { judgedWait, pollWhenDue } from "./wait-on/wait-watch.ts";
import type { Judged } from "./wait-on/wait-verdict.ts";
import { askCut, WAIT_ITEM_SEPARATOR, waitLabel, type Woke } from "./wait-on/wait-types.ts";
import { paneShowsBackground } from "./background-work.ts";
import { transcriptBackground } from "./transcript-background.ts";
import { recordStaleBlock } from "./queue/queue-pull-heads.ts";
import { type StaleBlock, staleBlockNote } from "./board-view/stale-block.ts";
import { type PullHead } from "./board-view/view-types-and-filters.ts";
import type { PullFeedback } from "../plugins/contracts/code-host.ts";
import { type PoolContext } from "./pool-context.ts";
import { logEvent, shortReason } from "./queue/run-log.ts";
import { type CheckAnswer } from "./pool-checks.ts";
import type { RoundOptions } from "./queue/queue-cap.ts";
import { type QueueAnswer } from "./pool-merge-queue.ts";
import { watchLogin } from "./claude-login-hold.ts";
import { recordOpenedPulls, watchWaitedPulls } from "./pool-wait-pulls.ts";
import { freshAgentOnce } from "./pool-fresh-agent.ts";
import {
  clearResolvedConflict, conflictOnlyOf, dropUnwatched, finishedNow, stallLine,
  stoppedWithNoOutcome, stoppedWorking, unreadableLine, waitSeamsOf, watchAllowance,
} from "./pool-watch-m1.ts";

/**
 * The longest a grill new-ticket run may work, from its start or from the person's last answer: it waits on the person between its questions, so it
 * has longer. The person can stop it.
 */
export const WRITER_GRILL_LIMIT_MS = 4 * 60 * 60_000;

/**
 * The longest a grill new-ticket run waits for the person to answer its question, from when its agent ended its turn with it. A run nobody answers
 * is failed, saying so (A11-129).
 */
export const WRITER_ANSWER_WAIT_MS = 4 * 60 * 60_000;

/** What the board tells a worker whose run is idle with no background work to wake it, once (A11-85). */
const BACKGROUND_GONE_PROMPT = "your background work is gone; check it and carry on";

/** How long a pass waits for one of herdr's listings, in ms: the cut a synchronous `herdr` call has always had. The wait holds no loop (A11-282). */
export const HERDR_READ_MS = 30_000;

/**
 * Each finished run whose outcome file was unreadable is checked again on every pass (A11-118). A file written after the run ended is read: a
 * corrected one ends the run on its real outcome, so the board moves it off Needs you without a Dismiss. A file that is still wrong changes nothing.
 */
/** Whether a fresh outcome of an unreadable finished run ends it: a valid one other than `working`, which takes no note once a run has ended (A11-118). PURE. */
export const endsUnreadable = (fresh: WrittenOutcome | null): fresh is WrittenOutcome =>
  fresh !== null && fresh.kind !== "working" && !(fresh.kind === "needs-human" && fresh.unreadable === true);

/**
 * How a publish run ended, as the publisher plugin reads its outcome (A11-161). A run that was started before the publisher was switched off still ends, and is read by core's own protocol,
 * which every publisher shares: nothing of a chat service is in it.
 */
export const readPublishResult = ({ publisher }: PoolContext, outcomeText: string, dir: string) => (publisher === undefined ? publishResult(outcomeText, dir) : publisher.result(outcomeText, dir));

/**
 * Each running run's status, from one listing (label -> status): record its repositories, answer a start dialog, or end it. A batch's run is
 * watched once, through its first ticket: the others have no agent of their own. A run `resumed` this pass is not ended for having no outcome, nor woken for its wait or told of a decline: the status read
 * before its resume prompt is not its answer to it, and the resume already says to re-check its waits. Every run still running is watched for sitting idle at a prompt ({@link watchIdle}, A11-279).
 */
export async function watchRunning(ctx: PoolContext, status: ReadonlyMap<string, string>, resumed: ReadonlySet<string>): Promise<void> {
  const watched = new Set<string>();
  for (const listed of ctx.store.get().entries.filter((e) => e.phase === "running")) await watchListedRun(ctx, { status, resumed, watched }, listed);
  dropUnwatched(ctx.waitPolls, watched);
  dropUnwatched(ctx.pullReadAt, watched);
}

/** This pass's reads of the running runs, and the run labels it has watched. */
type RunPass = { status: ReadonlyMap<string, string>; resumed: ReadonlySet<string>; watched: Set<string> };

/** One running run as the queue holds it, with this pass's reads. */
type RunWatch = { entry: Entry; name: string; dir: string; folder: string; resumed: ReadonlySet<string>; status: ReadonlyMap<string, string> };

/** Whether a running run's watch ends here, and whether it is held out of Claude allowance. */
type RunPause = { done: boolean; outOfAllowance: boolean };

/** What a running run's pane read: the read itself or null, and the dialog in it or null. */
type RunDialogs = { read: PaneRead | null; prompt: PanePrompt | null };

/** A running run's ending: the run, its status, what its dialogs read, and its allowance hold. */
type RunFinish = { run: RunWatch; seen: string; dialogs: RunDialogs; outOfAllowance: boolean };

/** A running run's outcome settled: the run, its status, the run after its work was observed, and its allowance hold. */
type RunSettle = { run: RunWatch; seen: string; current: Entry; outOfAllowance: boolean };

/**
 * One listed running run, taken as the queue holds it now: the panes are read without holding the loop (A11-282), so the queue moves while a run is
 * watched, and one that ended meanwhile is left. A batch's run is watched once, through its first ticket.
 * @param ctx the pool
 * @param pass this pass's reads and the runs it has watched
 * @param pass.status the listing's status by label
 * @param pass.resumed the runs resumed this pass
 * @param pass.watched the run labels already watched this pass
 * @param listed the run as the listing held it
 */
async function watchListedRun(ctx: PoolContext, pass: RunPass, listed: Entry): Promise<void> {
  const entry = ctx.store.get().entries.find((e) => e.ticket.key === listed.ticket.key);
  if (entry?.phase !== "running") return;
  const place = runPlace(ctx, entry);
  if (pass.watched.has(place.name)) return;
  pass.watched.add(place.name);
  await watchOneRun(ctx, { entry, name: place.name, dir: place.dir, folder: place.folder, resumed: pass.resumed, status: pass.status });
}

/**
 * One running run's watch, past its listing and dialog checks: its repositories and opened pulls, any hold on it, its dialogs, and how it ends.
 * @param ctx the pool
 * @param run the run as the queue holds it, with this pass's reads
 */
async function watchOneRun(ctx: PoolContext, run: RunWatch): Promise<void> {
  const seen = run.status.get(run.name);
  if (seen === undefined || seen === "unknown") return endMissingRun(ctx, run, seen);
  await recordRunRepos(ctx, run, seen);
  const pause = await pauseRunForHold(ctx, run, seen);
  if (pause.done) return;
  const dialogs = await answerRunDialogs(ctx, run, seen);
  if (dialogs === null) return;
  await finishRunWatch(ctx, { run, seen, dialogs, outOfAllowance: pause.outOfAllowance });
}

/**
 * A running run whose status the listing lacks: herdr finds no agent in its workspace, and a run missed again is ended as crashed.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param seen the listing's status, or undefined when the listing lacks it
 */
function endMissingRun(ctx: PoolContext, run: RunWatch, seen: string | undefined): void {
  if (missedAgain(ctx, run.name)) end(ctx, run.entry, { kind: "crashed", reason: seen === undefined ? "its herdr workspace is gone" : "herdr finds no agent in its workspace" });
}

/**
 * A running run's repositories and the pull requests it opened: the repos are recorded when the folder's worktrees moved, and its opened pulls are read
 * without holding the loop, whatever its outcome will list (A11-358).
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param seen the pane's status as it was read
 */
async function recordRunRepos(ctx: PoolContext, run: RunWatch, seen: string): Promise<void> {
  ctx.misses.delete(run.name);
  if (["working", "idle", "done"].includes(seen)) ctx.startedHere.delete(run.name);
  const repos = worktreesIn(run.folder);
  if (repos.join("\n") !== run.entry.repos.join("\n")) update(ctx, (queue) => recordRepos(queue, run.entry.ticket.key, repos));
  await recordOpenedPulls(ctx, { ...run.entry, repos });
}

/**
 * A running run's hold before its dialogs: out of Claude allowance a worker waits for the reset (A11-434) -- its limit menu is no dialog for a person, and
 * its idle agent has not stopped -- and a login prompt or a run that ended meanwhile holds it here too.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param seen the pane's status as it was read
 * @returns whether the run's watch ends here, and whether it is held out of allowance
 */
async function pauseRunForHold(ctx: PoolContext, run: RunWatch, seen: string): Promise<RunPause> {
  const sitting = !["working", "idle", "done"].includes(seen);
  const outOfAllowance = await watchAllowance(ctx, run.entry, seen);
  const waitingForReset = outOfAllowance && sitting;
  if (!stillRunning(ctx, run.entry.ticket.key) || waitingForReset) return { done: true, outOfAllowance };
  const atLogin = await watchLogin(ctx, run.entry, seen);
  if (!stillRunning(ctx, run.entry.ticket.key) || atLogin) return { done: true, outOfAllowance };
  return { done: false, outOfAllowance };
}

/**
 * A running run's dialogs, answered without holding the loop: a start dialog for a sitting agent, then a Claude Code safety prompt is answered No and the agent
 * told why, any other is left for a person, with its first line (A11-174). Null when the run is answered, ended or left.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param seen the pane's status as it was read
 * @returns what the pane read, or null when the run's watch ends here
 */
async function answerRunDialogs(ctx: PoolContext, run: RunWatch, seen: string): Promise<RunDialogs | null> {
  const sitting = !["working", "idle", "done"].includes(seen);
  if (sitting && await answerStartDialog(ctx, runPlace(ctx, run.entry))) { dialogGone(ctx, run.entry); return null; }
  const read = sitting ? await readPane(ctx, runPlace(ctx, run.entry)) : null;
  const prompt = read?.read === "shown" ? read.prompt : null;
  if (prompt !== null && await declineSafetyPrompt(ctx, run.entry, runPlace(ctx, run.entry), prompt)) { dialogGone(ctx, run.entry); return null; }
  if (!stillRunning(ctx, run.entry.ticket.key) || restartOnDialog(ctx, run.entry, prompt)) return null;
  return { read, prompt };
}

/**
 * How a running run's watch ends once its dialogs are answered: its work is observed, and it is settled on its outcome file, or ended and woken as its
 * status says. An idle run out of allowance has not stopped without an outcome, and is not resumed: the allowance is what it waits for (A11-434).
 * @param ctx the pool
 * @param finish the run's watch and what its dialogs read
 * @param finish.run the run as the queue holds it
 * @param finish.seen the pane's status as it was read
 * @param finish.dialogs what the pane's dialogs read
 * @param finish.outOfAllowance whether the run is held out of Claude allowance
 */
async function finishRunWatch(ctx: PoolContext, finish: RunFinish): Promise<void> {
  const { run, seen, dialogs, outOfAllowance } = finish;
  const latest = () => ctx.store.get().entries.find((e) => e.ticket.key === run.entry.ticket.key) ?? run.entry;
  const current = observeRunWork(ctx, { run, seen, dialogs });
  if (stoppedWorking(seen) && outcomeWritten(run.dir)) return settleRunOutcome(ctx, { run, seen, current, outOfAllowance });
  if (outOfAllowance) return;
  const justTold = await retellDeclined(ctx, current, runPlace(ctx, run.entry), seen);
  if (!stillRunning(ctx, run.entry.ticket.key)) return;
  if (seen === "working") await watchStall(ctx, latest(), seen);
  else if (!justTold && !run.resumed.has(run.name) && stoppedWithNoOutcome(ctx, latest(), seen)) endWithNoOutcome(ctx, latest());
  await watchIdle(ctx, latest(), seen);
}

/** Whether the run of `key` is still running in the queue as it is now: its pane was read, or its worker prompted, without holding the loop (A11-282). */
const stillRunning = (ctx: PoolContext, key: string): boolean => ctx.store.get().entries.find((e) => e.ticket.key === key)?.phase === "running";

/**
 * A run whose outcome file is there and its agent idle or done: its outcome is read and settled. A run still running after its outcome was read wrote
 * `working`: its idle clock runs, and may mark it stalled, and a decline it was not yet told of is told now, not to a run that just ended.
 * @param ctx the pool
 * @param after the settled run and the reads its ending needs
 * @param after.run the run as the queue held it
 * @param after.seen the pane's status as it was read
 * @param after.current the run as the queue holds it after its work was observed
 * @param after.outOfAllowance whether the run is held out of Claude allowance
 */
async function settleRunOutcome(ctx: PoolContext, after: RunSettle): Promise<void> {
  const { run, seen, current, outOfAllowance } = after;
  const latest = () => ctx.store.get().entries.find((e) => e.ticket.key === run.entry.ticket.key) ?? run.entry;
  settle(ctx, current, parseOutcome(readFileSync(join(run.dir, OUTCOME_FILE), "utf8"), { talk: current.talk === true }));
  if (!sameRun(ctx, current) || isRoundBeingChecked(ctx, current)) return;
  if (run.resumed.has(run.name) || outOfAllowance) return;
  if (!ctx.attachRetries.has(run.name) && !ctx.writeRetries.has(run.name)) await watchStall(ctx, current, seen);
  watchWaitedPulls(ctx, latest(), seen);
  await retellDeclined(ctx, latest(), runPlace(ctx, run.entry), seen);
  await watchIdle(ctx, latest(), seen);
}

/**
 * A running run's work, observed as its status says: the line a trust defect reads, the unread block it logs, and the step the worker says it is on,
 * read while it works, so the page shows it as the worker moves on (A11-219). Returns the run as the queue holds it once its work is recorded.
 * @param ctx the pool
 * @param reads the run, its status, and what its dialogs read
 * @param reads.run the run as the queue holds it
 * @param reads.seen the pane's status as it was read
 * @param reads.dialogs what the pane's dialogs read
 * @returns the run after its work was recorded
 */
function observeRunWork(ctx: PoolContext, reads: { run: RunWatch; seen: string; dialogs: RunDialogs }): Entry {
  const { run, seen, dialogs } = reads;
  const promptLine = trustDefectLine(ctx, run.entry, dialogs.prompt);
  const latest = () => ctx.store.get().entries.find((e) => e.ticket.key === run.entry.ticket.key) ?? run.entry;
  logUnreadBlock(latest(), seen, dialogs.read);
  updateEach(ctx, runMembers(ctx, run.entry), (queue, member) => observe(queue, member, seen, promptLine, ctx.now()));
  const current = latest();
  recordWrittenStep(ctx, current);
  return current;
}

/** The run `entry`, whose agent stopped with no outcome file, gets one fresh agent on its own branch (A11-490); the second time, it ends `no-outcome`, as it did. `ctx` is the pool's. */
function endWithNoOutcome(ctx: PoolContext, entry: Entry): void {
  if (!freshAgentOnce(ctx, entry, { site: "no-outcome", why: "it stopped without writing an outcome" })) end(ctx, entry, { kind: "no-outcome" });
}

/**
 * Move a working run's idle clock on `seen`, and log once when the run is first marked stalled. A run that declared the events it waits on has them read, off the tick, while it is idle (A11-245); when the board first
 * judges the wait over, or past its deadline, the note's `woke` says so, and the worker is prompted once. Nothing is ended and no key is sent.
 */
async function watchStall(ctx: PoolContext, entry: Entry, seen: string): Promise<void> {
  const { now, stallMs, store, waitPolls } = ctx;
  const { name } = runPlace(ctx, entry);
  const find = () => store.get().entries.find((e) => e.ticket.key === entry.ticket.key)?.working;
  const before = find();
  const wasResumed = before?.resumed === true;
  const background = seen === "working" || before?.waits !== undefined ? null : await runBackground(ctx, entry);
  if (before !== undefined && stoppedWorking(seen)) pollWhenDue(waitPolls, name, before, now, waitSeamsOf(ctx, entry, before), (wait, why) => log(unreadableLine({ who: entry.batch ?? entry.ticket.key, wait, why, until: deadlineOf(before) })));
  const judged = before === undefined ? null : judgedWait(waitPolls, name, before);
  // One time for every ticket of a batch, so a wake they share carries the same `at` on each.
  const at = now();
  updateEach(ctx, runMembers(ctx, entry), (queue, member) => watchWorking(queue, member, seen, at, stallMs, background, judged));
  await sayStallNotes(ctx, { entry, before, note: find(), wasResumed, judged });
}

/** A run's working note before and after its stall watch, with the reads the changes need. */
type StallNotes = { entry: Entry; before: WorkingNote | undefined; note: WorkingNote | undefined; wasResumed: boolean; judged: Judged | null };

/**
 * What a run's working note's changes say once: first marked stalled, resumed after background work was gone, and woken on its judged wait.
 * @param ctx the pool
 * @param notes the note before and after the watch, and the reads the changes need
 * @param notes.entry the run as the queue holds it
 * @param notes.before the working note before the watch
 * @param notes.note the working note after the watch
 * @param notes.wasResumed whether the note was already resumed before the watch
 * @param notes.judged the wait's latest completed reading, or null
 */
async function sayStallNotes(ctx: PoolContext, notes: StallNotes): Promise<void> {
  const { entry, before, note, wasResumed, judged } = notes;
  if (before?.stalled !== true && note?.stalled === true) log(stallLine(entry.batch ?? entry.ticket.key, note, ctx.settings.stallMinutes));
  if (!wasResumed && note?.resumed === true) await promptBackgroundGone(ctx, entry);
  if (note !== undefined && isNewWake(before, note)) await wakeWorker(ctx, entry, note, note.woke, judged);
}

/** Whether this pass wrote a wake the worker has not been prompted for: the `note` read after the pass has a `woke` its `before` note lacked. A repeat note carries the earlier wake's `woke` (HEY-233), so the wakes are told apart by their `at`, not by `woke` being unset. PURE. */
function isNewWake(before: WorkingNote | undefined, note: WorkingNote): note is WorkingNote & { woke: Woke } {
  return note.woke !== undefined && note.woke.at !== before?.woke?.at;
}

/**
 * Prompt a run's worker, once, for the wait the note's `woke` says ended or passed its deadline (A11-245). `woke` was written to the note before this is called, so a restart or a repeated tick never sends it twice. A prompt herdr
 * refuses is counted and the wake is offered again on the next pass, up to {@link MAX_WAKE_TRIES}, after which the run is marked stalled with the refusal. Each prompt, taken or refused, is a `wake` event in the log of every ticket of the run (HEY-43):
 * the note that says `woke` goes with the run, and the log is kept when its card is dismissed. A run a person stopped while herdr answered has ended, and logs none: its end stays the newest event, which its Timeline words.
 */
async function wakeWorker(ctx: PoolContext, entry: Entry, note: WorkingNote, woke: Woke, judged: Judged | null): Promise<void> {
  const who = entry.batch ?? entry.ticket.key;
  const text = wakePrompt(woke, note.waits === undefined ? null : judged?.verdict ?? null, deadlineOf(note));
  const refusal = await sendToAgentAsync(ctx, runPlace(ctx, entry), text);
  recordWake(ctx, entry, { note, woke, refusal });
  log(refusal === null ? wakeLine(who, woke) : `${who} could not be prompted for its wait: ${refusal}`);
}

/** The log line of a worker the board prompted for its wait, once (A11-245). PURE. */
const wakeLine = (who: string, woke: Woke): string =>
  `${who} was prompted once ${woke.why === "late" ? "because its wait passed its deadline" : `because what it waited on ${woke.why === "failed" ? "failed" : "finished"}`}`;

/** One wake prompt as sent: the note it was sent for, why, and herdr's refusal of it, or null when herdr took it. */
type SentWake = Readonly<{ note: WorkingNote; woke: Woke; refusal: string | null }>;

/** Records the prompt `sent` on each ticket of the run of `entry` that `ctx` still holds as that run: its `wake` event, and, for a refusal, the try counted on the ticket's note. */
function recordWake(ctx: PoolContext, entry: Entry, sent: SentWake): void {
  const { woke, refusal } = sent;
  const members = runMembers(ctx, entry).filter((member) => sameRun(ctx, member));
  const at = ctx.now();
  const event = wakeEvent(sent);
  const marked = (queue: Queue, member: string): Queue =>
    (refusal === null ? queue : replace(queue, member, (held) => (held.working === undefined ? held : { ...held, working: wakeRefused(held.working, refusal, woke) })));
  updateEach(ctx, members, (queue, member) => logEvent(marked(queue, member), member, at, event));
}

/** The `wake` event of a sent prompt: its `woke`, what its `note` waited on, and herdr's `refusal` of it. PURE. */
function wakeEvent({ note, woke, refusal }: SentWake) {
  return {
    kind: "wake" as const, why: woke.why, wait: wakeWaitOf(note), ...(woke.on === undefined ? {} : { pending: woke.on }),
    ...(refusal === null ? { accepted: true } : { accepted: false, refusal: shortReason(refusal) ?? refusal }),
  };
}

/** What a run waited on, as the `wake` event of `note` names it (HEY-43): each item of its `waits`, or the background work its own shell holds, by the name it gave in `waitingOn` when it gave one. PURE. */
function wakeWaitOf({ waits, waitingOn }: WorkingNote): string {
  if (waits !== undefined) return waits.map((wait) => oneItem(waitLabel(wait))).join(WAIT_ITEM_SEPARATOR);
  return waitingOn === undefined ? "background" : `background ${oneItem(askCut(waitingOn))}`;
}

/** The item `label` of a `wake` event's `wait`, free of the `;` that separates the items: an ask or a job's name is a person's text. PURE. */
const oneItem = (label: string): string => label.replaceAll(";", ",");

/**
 * The background work the run `entry` has, as the board's {@link Background}: what its transcript shows when it has one (`live`, or `over`), else what its pane shows,
 * read through `ctx`. A transcript is read first because the pane cannot say: a background agent alone leaves no count on the status line. Null when neither can be
 * read, so the thirty-minute rule decides alone. A declared wait ignores it, so `watchStall` does not ask.
 */
async function runBackground(ctx: PoolContext, entry: Entry): Promise<Background> {
  return (await transcriptBackground(ctx, entry)) ?? paneBackground(ctx, entry);
}

/**
 * The background work a run's pane shows: `live` when its status line counts a shell, a Monitor or background tasks, `none` when it counts none (a lone
 * agent included, which the pane cannot show), and null when herdr cannot read the pane.
 */
async function paneBackground(ctx: PoolContext, entry: Entry): Promise<Background> {
  const { herdrCall, settings } = ctx;
  if (entry.pane === undefined) return null;
  try {
    const pane = await herdrCall(["--session", settings.herdrSession, "pane", "read", entry.pane, "--source", "visible", "--lines", "6"], HERDR_READ_MS);
    return paneShowsBackground(pane) ? "live" : "none";
  } catch {
    return null;
  }
}

/** Tell a run's worker, once, that its background work is gone: it checks it and carries on. A refusal is said, and nothing else is sent. */
async function promptBackgroundGone(ctx: PoolContext, entry: Entry): Promise<void> {
  const refusal = await sendToAgentAsync(ctx, runPlace(ctx, entry), BACKGROUND_GONE_PROMPT);
  if (refusal !== null) log(`${entry.batch ?? entry.ticket.key} could not be told its background work is gone: ${refusal}`);
}

/**
 * A person answered a parked run: its outcome is marked stale, so the stop hook asks for a new one, and the run is live again. The mark is when the run
 * parked. A file the worker wrote after that is its new outcome, and the hook judges it as written; the file it parked on stays where it is (A11-152).
 */
export function resume(ctx: PoolContext, entry: Entry): void {
  const { dir } = runPlace(ctx, entry);
  markOutcomeStale(dir, entry.finishedAt ?? ctx.now());
  markLive(ctx, entry);
}

/** Mark a parked run live again with a fresh stop count. An outcome file written since it parked stays: it is the run's new outcome. */
export function markLive(ctx: PoolContext, entry: Entry): void {
  rmSync(join(runPlace(ctx, entry).dir, STOP_COUNT_FILE), { force: true });
  updateEach(ctx, runMembers(ctx, entry), markResumed);
}

/**
 * What the watch does about a finished run's open pull requests once it has recorded what it read: a conflict that was resolved is forgotten, and the rerun of a cancelled gate is asked for.
 */
export async function answerReadPulls(ctx: PoolContext, entry: Entry, open: readonly { url: string; read: PullFeedback }[]): Promise<Entry | undefined> {
  clearResolvedConflict(ctx, entry, open);
  // An approved, armed pull request that sits BLOCKED behind a cancelled duplicate run of its required check has the run rerun, once for the head (A11-342): no worker is asked, and the run's log says so. A run a person stopped, one the tracker settled and one that
  // ended with nothing more to do are left alone, as the base merge leaves them (`mergesBase`).
  if (mergesBase(entry) && !(await rerunCancelledGates(ctx, entry, open))) return undefined;
  return finishedNow(ctx, entry);
}

async function rerunCancelledGates(ctx: PoolContext, entry: Entry, open: readonly { url: string; read: PullFeedback }[]): Promise<boolean> {
  for (const pull of open) {
    if (finishedNow(ctx, entry) === undefined) return false;
    await rerunCancelledGate(ctx, entry, pull);
  }
  return true;
}

/** Says which of the open pull requests change more files than were read. */
export function sayPartialFiles(entry: Entry, open: readonly { url: string; read: PullFeedback }[]): void {
  const partial = open.filter(({ read }) => !read.filesComplete).map(({ url }) => url);
  if (partial.length > 0) log(`${entry.ticket.key}: ${partial.join(", ")} changes more than the 100 files read, so the files past those read are unknown and hold nothing`);
}

/** What one pass of the watch read that a feedback round is queued from. */
export type RoundToQueue = Readonly<{
  lines: readonly string[]; blocks: readonly StaleBlock[]; reviewer: readonly string[]; checks: CheckAnswer; removals: QueueAnswer; readable: readonly { url: string; read: PullFeedback }[];
}>;

/** `options` with the conflicts the round answers when they are all it answers, so it is not one of the board's own rounds (A11-374): the run has one line of feedback, the conflict lines of its pull requests. PURE apart from the read of the base merges. */
export function conflictAware(ctx: PoolContext, options: RoundOptions, { readable, lines }: { readable: readonly { url: string; read: PullFeedback }[]; lines: readonly string[] }): RoundOptions {
  const conflictOnly = lines.length === 1 ? conflictOnlyOf(ctx, readable, lines[0]) : undefined;
  return conflictOnly === undefined ? options : { ...options, conflictOnly };
}

/** Whether this pass starts a round of the run's worker for something other than a conflict: new review feedback on a watched run, or any of `lines` (red checks, the merge queue's removals, a reviewer's request). PURE. */
export function startsAnotherRound(entry: Entry, readable: readonly { url: string; read: PullFeedback }[], lines: readonly (string | null)[]): boolean {
  const since = entry.finishedAt ?? 0;
  const newFeedback = isWatched(entry) && readable.some(({ read }) => read.state === "open" && read.feedbackAt !== null && read.feedbackAt > since);
  return newFeedback || lines.some((line) => line !== null);
}

/**
 * The heads as the watch records them (A11-258): `mergeable` is kept only for a run that ended `needs-human` on a requested change (`outcomeBlocks`), the one run that reads it. GitHub recomputes it for every open pull request
 * whenever its base moves, so recording it for the rest would rewrite the queue for a field nothing reads. PURE.
 */
export function withMergeableForBlocked(heads: Readonly<Record<string, PullHead>>, entry: Entry): Readonly<Record<string, PullHead>> {
  if (entry.outcomeBlocks !== undefined) return heads;
  return Object.fromEntries(Object.entries(heads).map(([url, { mergeable: _unread, ...rest }]) => [url, rest]));
}

/** The head the board merged the base into a pull request from: the one the `updated` check record names (A11-215), or the one the board's merge of the base recorded (`merging` or `behind`, A11-286, kept in memory). Undefined when it did neither. */
export function headUpdatedFromMain(ctx: PoolContext, entry: Entry, url: string): string | undefined {
  const updated = entry.checkHeads?.[url];
  const merged = ctx.baseMerges.get(url);
  const heads = [updated?.step === "updated" ? updated.head : undefined, merged?.step === "merging" || merged?.step === "behind" ? merged.head : undefined];
  // Either record may be the earlier one: the head the run's outcome still holds is the one the next push moves it from.
  return heads.find((head) => head !== undefined && head === entry.outcomeHeads?.[url]) ?? heads.find((head) => head !== undefined);
}

/**
 * Flag a finished run whose pull request has sat changes requested for more than the stale-block limit minutes with no new push and no run (A11-213): the note becomes its `handedBack`, so the board reads Needs you, and
 * it goes again once a push, an approval or a round ends the block. Written only when it changes, as the heads are. A run's heads are those the watch has just recorded.
 */
export function flagStaleBlock(ctx: PoolContext, key: string): void {
  flagHandedBack(ctx, key, (queue, entry, at) => recordStaleBlock(queue, key, staleBlockNote(entry, at), at));
}

/** Write what `record` makes of the queue for the run `key` when it changes the run's `handedBack`, and nothing otherwise. */
function flagHandedBack(ctx: PoolContext, key: string, record: (queue: Queue, entry: Entry, at: number) => Queue): void {
  const { now, store } = ctx;
  const entry = store.get().entries.find((e) => e.ticket.key === key);
  if (entry === undefined) return;
  const next = record(store.get(), entry, now());
  if (next.entries.find((e) => e.ticket.key === key)?.handedBack !== entry.handedBack) update(ctx, () => next);
}
