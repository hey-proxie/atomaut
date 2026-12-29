// @ts-check
/**
 * module: a run's agent reached by its pane, the restart the board reads, and the prompt that resumes a run a restart or an idle spell left at a prompt (A11-279)
 *
 * HERDR 0.9.3 LISTS CLAUDE AGENTS WITH NO NAME, so `herdr agent prompt t-a11-270` answers `agent_not_found` even for a run herdr lists. On 2026-10-25 the host rebooted, herdr brought every session back
 * "Interrupted", and every prompt the board sent after it was refused by name, so the runs sat dead for up to 1h40m while their cards said running. Every `agent prompt | read | send-keys` of ticket mode
 * now goes through {@link agentTargetAsync}: the run's pane, or the root pane of the workspace herdr lists under the run's label. Never the name.
 *
 * A RESTART IS READ, NOT GUESSED. `restarts.json` in the state folder keeps this boot's id and when herdr's service last started. A new boot id, a new herdr start, or this instance's first watch pass is a restart,
 * and every live run whose agent is idle at a prompt, or whose pane shows it was interrupted, and that has written no outcome since, is sent {@link RESUME_PROMPT} once, in that pass or, for a run still owed one, a later one, and its card says so.
 * A run whose workspace is gone is not here: `reconcile` (pool-readopt.ts) queues it again, first, with a line in its brief.
 *
 * WHAT A BOOT OR A HERDR RESTART OWES OUTLIVES THE INSTANCE (HEY-357). `restarts.json` lists the runs still to be resumed ({@link owedAfter}) until each is dealt with, and a later pass, a new instance's included,
 * judges each by the restart that owes it, not by its own start. After a boot or a herdr restart a run's own background shells are gone, so only a declared wait on something outside the host keeps it waiting, and a run whose shell ended so is told (HEY-398, restart-wake.ts).
 * The look at the reviewers such a restart took is owed the same way, until it ends (HEY-382).
 *
 * A PANE THAT LOST THE RUN'S ENVIRONMENT IS STARTED AGAIN BEFORE IT IS PROMPTED (A11-279). herdr restores a pane's directory and session, not the `--env` the board gave `workspace create`, and a prompt cannot give a running Claude its
 * `ATOMAUT_TICKET`. So a run about to be resumed has its Claude process's environment read ({@link lostEnvironment}); one that lacks a key of {@link runEnvironmentOf} is queued for `reseatRuns` (pool-reseat.ts), which starts it again
 * in the same folder with `--resume` and the resume prompt. A run that is working is only noted, and started again when its agent first sits at a prompt. A read that fails leaves the run alone.
 *
 * AN IDLE RUN IS NEVER SHOWN AS RUNNING. A running run whose agent has sat idle for {@link IDLE_RESUME_MS} with no outcome but a `working` note is resumed once, and its card says since when. Still idle as long
 * again after that, it ends `needs-human` with its pane kept, so the chairman's session can answer it there. A run on a declared wait still inside its `until`, or with background work running ({@link hasBackgroundWork}), is waiting, not idle; one the board already woke for its wait keeps A11-245's one wake and its stall.
 */
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

import { withoutKeys } from "../../lib/values/without-keys.ts";
import { isBackgroundShown } from "../background-work/background-work.ts";
import { IDLE_RESUME_MS } from "../background-work/idle-limit.ts";
import { transcriptBackground } from "../background-work/transcript-background.ts";
import { escalationReason } from "../decisions/escalation.ts";
import { frozenMatcher } from "../host-pressure/relief.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, runMembers, runPlace, updateEach } from "../pool/pool-state.ts";
import { end } from "../pool-settle/pool-settle.ts";
import type { Entry, Queue, ResumeNote } from "../queue/queue-entries-and-outcomes.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { BACKGROUND_WAIT_MS, deadlineOf } from "../wait-on/wait-note.ts";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";
import { readScreen, SENT_AGAIN, SENT_ONCE } from "./agent-pane.ts";
import { isAwaitingOutcome } from "./awaits-outcome.ts";
import { lostEnvironment, noteLostEnvironment } from "./lost-environment.ts";
import { outsideWaitAnswer } from "./outside-wait.ts";
import { lookAtReviewers } from "./owed-look.ts";
import { hasRefusedSince, hasResumedSince, isRestartable, isStillOwed, isTriedAgain, judgedBy } from "./owed-runs.ts";
import type { OwedRun, RestartRead } from "./owed-runs.types.ts";
import { isUntoldDecline } from "./pool-decline.ts";
import { freshAgentOnce } from "./pool-fresh-agent.ts";
import type { AtPrompt, IdleTailPr, JudgedRun, PromptAtPr, PromptOnePr, ReseatPr, ResumeOrReseatPr, ResumeOverPr, ResumeRunGiven, RunFolderAndOwed, ScreenRead, WatchedRun } from "./pool-resume.types.ts";
import { readRestartOwed, settleOwed, settleResumed, settleRun } from "./restart-reading.ts";
import { isOwed, isOwedAfterBoot, noteWorkingOnce, recordWake, staysOwed, wakeOf, wakeStillOwed } from "./restart-wake.ts";
import { answeredResumeMenu, MENU_WATCH_MS, onResumeMenu, watchBoardRunMenus, watchForResumeMenu } from "./resume-menu.ts";
import { resumePrompt, utcClock } from "./resume-prompt.ts";
export { IDLE_RESUME_MS } from "../background-work/idle-limit.ts";
export { agentTargetAsync, offerToAgentAsync, readScreen, sendToAgentAsync, SENT_AGAIN, SENT_ONCE } from "./agent-pane.ts";
export { reseatMoved } from "./moved-workspaces.ts";
export { LIVE_RESTART_READS, readRestart, RESTARTS_FILE } from "./restart-reading.ts";




/** The one line the board sends a run a restart or an idle spell left at a prompt. One line, RESUME_PROMPT, resumePrompt, utcClock };


/** What the pane of an interrupted Claude Code session shows: `Interrupted · What should Claude do instead?`. */
const INTERRUPTED = "Interrupted";

/**
 * Record the board's resume of a run on every ticket of it, as `note`, and its idle clock as it was. PURE.
 * @param queue The queue as the store holds it.
 * @param key The ticket's key.
 */
const recordResume = (queue: Queue, key: string, note: ResumeNote): Queue => replace(queue, key, (entry) => ({ ...entry, resume: note }));

/**
 * A run the board may resume: a live ticket run with no person at its terminal. PURE.
 * @param entry The run's queue entry.
 */
const isResumable = (entry: Entry): boolean => entry.phase === "running" && entry.talk !== true;

/**
 * Whether the run of `entry` is still one the board may resume, in the queue as it is now: a pane was read meanwhile without holding the loop, and the run may have ended.
 * @param context The pool context.
 */
const isStillResumable = (context: PoolContext, entry: Entry): boolean => {
  const held = context.store.get().entries.find((error) => error.ticket.key === entry.ticket.key);
  return held !== undefined && isResumable(held);
};

/** Whether the run of `entry`, as `context` holds it now, has the idle clock it had at `since`: a person's typing (HEY-5) clears it while herdr is asked, and the run is then not resumed as well. */
const isStillIdleSince = (context: PoolContext, entry: Entry, since: number): boolean => context.store.get().entries.find((error) => error.ticket.key === entry.ticket.key)?.idleSince === since;

/**
 * After a restart, every running run whose agent is idle (or done) at a prompt, or whose pane shows it was interrupted, and that has written no outcome but a `working` note, is sent the resume prompt once. A run
 * working, that wrote its outcome, or that has a declined safety prompt it is about to be told of, is left to the watch. A run a boot or a herdr restart owes a resume is looked at on every pass, in this instance
 * or a later one, until it is settled (HEY-357): one on a dialog, or not yet readable, is not lost. A refusal is on the card and in the log. Returns the herdr names of the runs it prompted, which the rest of this
 * pass neither ends for having no outcome nor prompts again: the status it read was taken before the prompt. On an instance's own start herdr kept every session, so a run that is owed nothing, was not
 * interrupted and is waiting (on a declared wait inside its `until`, on background work, or stalled after the board woke it for its wait) is left as it is.
 * No restart and nothing owed, which is nearly every pass, asks herdr nothing and takes no turn of the event loop (A11-282).
 * @param context The pool context.
 * @param status The status this pass read, by the pane's name.
 */
export function resumeAfterRestart(context: PoolContext, status: ReadonlyMap<string, string>): ReadonlySet<string> | Promise<ReadonlySet<string>> {
  const read = readRestartOwed(context);
  if (read instanceof Promise) return resumeOnceRead(context, status, read);
  return isNothingToDo(read) ? new Set<string>() : afterRestart(context, status, read);
}

/** {@link resumeAfterRestart} of `context` on `status`, where the restart is still being `read`. */
async function resumeOnceRead(context: PoolContext, status: ReadonlyMap<string, string>, read: Promise<RestartRead>): Promise<ReadonlySet<string>> {
  const later = await read;
  return isNothingToDo(later) ? new Set<string>() : afterRestart(context, status, later);
}

/** Whether a pass comes after no `restart` and no run is `owed` one. PURE. */
const isNothingToDo = ({ restart, owed }: RestartRead): boolean => restart === null && Object.keys(owed).length === 0;

/**
 * A pass after a restart, or with runs still owed one, on the `status` it read: the reviewers a restart left without a pane are started again (HEY-141, reviewer-after-restart/restart-reviewers.ts), beside the
 * resume of the runs of `context` left at a prompt and not waited for, so a slow code host delays no run's prompt. `read` is what this pass read of the restart.
 */
function afterRestart(context: PoolContext, status: ReadonlyMap<string, string>, read: RestartRead): Promise<ReadonlySet<string>> {
  const { restart, reviewers } = read;
  if (restart !== null) lookAtReviewers(context, restart, reviewers);
  if (restart === "boot" || restart === "herdr") watchBoardRunMenus(context);
  return promptAfter(context, status, read);
}

/**
 * Prompts each resumable run in turn, after the owed runs that may no longer be resumed are taken off the record. A run held on the spent allowance is not prompted: the allowance watch tells it to carry on once
 * its reset has passed (A11-434), and a prompt before then is refused again, one after it would be a second.
 * @param context The pool context.
 * @param status The status this pass read, by the pane's name.
 * @param read The restart this pass is after, and the runs owed one.
 */
async function promptAfter(context: PoolContext, status: ReadonlyMap<string, string>, read: RestartRead): Promise<ReadonlySet<string>> {
  const prompted = new Set<string>();
  const { entries } = context.store.get();
  settleOwed(context, Object.entries(read.owed).filter(([key, owed]) => !isStillOwed(entries.find((error) => error.ticket.key === key), owed)).map(([key]) => key));
  const restartableEntries = entries.filter(isRestartable);
  for (const listed of restartableEntries) {
    await promptOne({ ctx: context, status, read, listed, prompted });
  }
  return prompted;
}

/**
 * One run the restart prompts, or leaves alone: it is taken as the queue holds it now, settled when the restart has nothing left to do for it, and otherwise looked at ({@link lookAtRun}). A run already prompted
 * in this pass is not prompted again, and one herdr refused a boot's prompt is left for a minute, counted with the prompted so the watch does not end it meanwhile for having no outcome.
 * @param pr the pool, the status this pass read, the restart, the listed run and the runs prompted so far
 */
async function promptOne(pr: PromptOnePr): Promise<void> {
  const { ctx: context, read, listed, prompted } = pr;
  const entry = context.store.get().entries.find((held) => held.ticket.key === listed.ticket.key);
  if (entry === undefined || !isResumable(entry)) return;
  const judged = judgedBy(read, entry);
  const place = runPlace(context, entry);
  if (judged === null || prompted.has(place.name)) return;
  if (judged.owed !== undefined) watchForResumeMenu(context, place.name, judged.owed.at + MENU_WATCH_MS);
  if (isDealtWith(context, entry, { dir: place.dir, owed: judged.owed })) return settleRun(context, entry);
  if (judged.owed !== undefined && hasRefusedSince(entry.resume, judged.owed) && isRefusedJustNow(entry.resume, context.now())) return void prompted.add(place.name);
  await lookAtRun(pr, { entry, place, ...judged });
}

/**
 * Whether the restart has nothing left to do for the run of `entry`, in the folder `directory`: it wrote its outcome, the watch of `context` is about to tell it of a decline, or it has had the resume it is `owed`. A herdr
 * restart's refused prompt counts as had: the idle watch tries it again.
 */
function isDealtWith(context: PoolContext, entry: Entry, { dir: directory, owed }: RunFolderAndOwed): boolean {
  if (!isAwaitingOutcome(entry, directory) || isUntoldDecline(context, entry)) return true;
  return owed !== undefined && hasResumedSince(entry.resume, owed) && !isTriedAgain(entry.resume, owed);
}

/** Whether the run in `directory` wrote its outcome file after the restart `owed` was read: it has run since, and a prompt would tell it of a restart it is past. */
const isWrittenSince = (directory: string, owed: OwedRun | undefined): boolean => owed !== undefined && (outcomeWrittenAt(directory) ?? 0) > owed.at;

/**
 * A run the restart still has something to do for (`run`, on the pool, status and prompted runs of `pr`): told of a lost environment when it works, or has worked since the restart ({@link isWrittenSince}), and
 * prompted when it sits at a prompt ({@link atPrompt}). A working run that may yet be owed its wake ({@link staysOwed}) stays owed: a restored session can read `working` while it loads.
 */
async function lookAtRun(pr: PromptOnePr, run: JudgedRun): Promise<void> {
  const { ctx: context, status } = pr;
  const { entry, place, owed } = run;
  const seen = status.get(place.name);
  const isWritten = isWrittenSince(place.dir, owed);
  if (seen !== "working" && !isWritten) return promptIfAtPrompt(pr, run, seen);
  if (isWritten || !staysOwed(context, entry, owed)) {
    await noteLostEnvironment(context, entry, place);
    return settleRun(context, entry);
  }
  await noteWorkingOnce(context, { entry, place, owed });
}

/** The run `run` of {@link lookAtRun} that is not working, seen as `seen`: prompted or queued to be started again when it is at a prompt, and settled when it is left on its wait, on the pool and prompted runs of `pr`. */
async function promptIfAtPrompt(pr: PromptOnePr, run: JudgedRun, seen: string | undefined): Promise<void> {
  const { ctx: context, prompted } = pr;
  const { entry, place, restart, owed } = run;
  const answer = await atPrompt({ ctx: context, restart, entry, place, seen, owedAt: owed?.at });
  if (answer === "waits") return settleRun(context, entry);
  if (answer === "menu") return void prompted.add(place.name);
  if (answer !== "prompt") return;
  prompted.add(place.name);
  const wake = wakeOf(entry, owed);
  await resumeOrReseat({ ctx: context, entry, place, note: { at: context.now(), after: "restart", ...(wake !== undefined && { restart: wake }) } });
  if (!context.reseating.has(place.name)) settleResumed(context, entry.ticket.key);
}

/**
 * Whether the run of `entry` at `place`, seen as `seen` this pass, is at a prompt the restart resumes: one that sits (idle or done), or one whose pane says it was
 * interrupted. A working one, or one on a dialog, is not; one on the resume menu has it answered ({@link answeredResumeMenu}); an instance restart does not prompt a run kept waiting on its own wait, nor a boot or a herdr restart one waiting on something outside the host ({@link outsideWaitAnswer});
 * and a run that stopped being resumable while the screen was read is not prompted. An `unknown` agent, which herdr may not read for an interrupted session, is resumed when its pane says it was interrupted.
 * @param pr the pool, the restart, the run, its place and the status this pass read for it
 */
async function atPrompt(pr: PromptAtPr): Promise<AtPrompt> {
  const { ctx: context, entry, place, seen } = pr;
  const isSitting = seen === "idle" || seen === "done";
  if (!isSitting && seen !== "unknown") return "not-yet";
  const screen = await readScreen(context, place);
  if (await answeredResumeMenu(context, entry, { screen, name: place.name })) return "menu";
  const isInterrupted = screen?.includes(INTERRUPTED) === true;
  if (!isSitting && !isInterrupted) return "not-yet";
  const left = isInterrupted ? null : await leftOnItsWait(pr, screen);
  if (left !== null) return left;
  return isStillResumable(context, entry) ? "prompt" : "not-yet";
}

/**
 * What the restart of `pr` answers for its run, at a prompt and not interrupted, when it leaves it unprompted, or null when it is to be prompted: nothing is typed yet on a run waiting for a person whose pane cannot be read, an instance's own start leaves a run kept waiting
 * ({@link isKeptWaiting}, over the `screen` already read), a boot or a herdr restart one waiting outside the host ({@link outsideWaitAnswer}).
 */
async function leftOnItsWait(pr: PromptAtPr, screen: string | null): Promise<"waits" | "not-yet" | null> {
  const { ctx: context, restart, entry } = pr;
  if (screen === null && entry.waiting === true) return "not-yet";
  if (restart === "instance") return await isKeptWaiting(context, entry, screen) ? "waits" : null;
  return outsideWaitAnswer(context, pr);
}

/** Whether the run of `entry` in `context`, which an instance's restart did not interrupt, is waiting, not stuck: on its wait ({@link isOnItsWait}), or on background work ({@link hasBackgroundWork}, over the `screen` already read). */
const isKeptWaiting = async (context: PoolContext, entry: Entry, screen: string | null): Promise<boolean> => isOnItsWait(context, entry) || hasBackgroundWork(context, entry, () => screen);

/**
 * Whether a run is on its declared wait: still inside its `until`, or stalled after the board woke it for it. That wake is A11-245's one prompt, after which the card says the run is stalled on the wait: a second
 * prompt would undo its "once".
 * @param context The pool context.
 * @param entry The run's queue entry.
 */
const isOnItsWait = (context: PoolContext, entry: Entry): boolean => doesWaitInside(context, entry) || entry.working?.woke !== undefined;

/**
 * Whether a run's `working` note names a wait still inside its `until`: the run is waiting on it, not idle.
 * @param context The pool context.
 * @param entry The run's queue entry.
 */
const doesWaitInside = (context: PoolContext, entry: Entry): boolean => {
  const note = entry.working;
  return note !== undefined && (note.waits !== undefined || note.waitingOn !== undefined) && context.now() < deadlineOf(note);
};

/**
 * Whether the idle watch leaves a run alone: it works, it wrote an outcome other than `working`, it is on its wait ({@link isOnItsWait}), it has a decline it was not yet told of, or a refused wake the restart's own pass tries again.
 * @param pr The arguments of the call.
 */
const isNotIdle = (pr: WatchedRun): boolean =>
  pr.seen === "working" || !isAwaitingOutcome(pr.entry, pr.dir) || isOnItsWait(pr.ctx, pr.entry) || isUntoldDecline(pr.ctx, pr.entry) || wakeStillOwed(pr.ctx, pr.entry);

/**
 * Whether a run noted as lacking its environment while it worked now sits at a prompt with nothing to tell it first: it is started again with the environment ({@link watchIdle}), unless it has background work running ({@link hasBackgroundWork}), which a new Claude would end.
 * @param pr The arguments of the call.
 */
const isLostEnvironmentAtPrompt = (pr: WatchedRun): boolean =>
  pr.ctx.envLost.has(runPlace(pr.ctx, pr.entry).name) && (pr.seen === "idle" || pr.seen === "done") && isAwaitingOutcome(pr.entry, pr.dir) && !isUntoldDecline(pr.ctx, pr.entry);

/**
 * Resume a run at a prompt: send it the resume prompt where it is, or, when its pane lacks the environment the board set at start ({@link lostEnvironment}), queue it for `reseatRuns`, which starts it again with the
 * environment and the prompt. A run restarted is not prompted twice. The environment was read without holding the loop: a run stopped meanwhile is neither prompted nor started again.
 * @param pr the pool, the run, its place and the note the resume records
 */
async function resumeOrReseat(pr: ResumeOrReseatPr): Promise<void> {
  const { ctx: context, entry, place, note } = pr;
  const lost = await lostEnvironment(context, entry, place);
  if (!isStillResumable(context, entry)) return;
  if (lost.length === 0) return resumeRun(context, entry, { place, note });
  context.envLost.delete(place.name);
  context.reseating.set(place.name, { key: entry.ticket.key, note });
  log(`${entry.batch ?? entry.ticket.key}'s pane lost ${lost.join(", ")}, so it is started again with them before it is resumed`);
}

/**
 * Send a run the resume prompt and record it on its card: the time, why, and herdr's refusal when it would not take it.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param given The run's place and the note the resume records.
 * @param given.place The run's place.
 * @param given.note The note the resume records.
 */
export async function resumeRun(context: PoolContext, entry: Entry, given: ResumeRunGiven): Promise<void> {
  const { place, note } = given;
  const who = entry.batch ?? entry.ticket.key;
  const prompt = resumePrompt(entry, note);
  const sender = isResumeSentAgain(context, entry, note) ? SENT_AGAIN : SENT_ONCE;
  const refused = await sender.send(context, place, prompt);
  if (refused === null) recordWake(context, entry, { note, prompt });
  updateEach(context, runMembers(context, entry), (queue, key) => recordResume(queue, key, refused === null ? note : { ...note, refused }));
  const what = note.after === "restart" ? `after a restart at ${utcClock(note.at)}` : `idle since ${utcClock(note.idleSince ?? note.at)}, at ${utcClock(note.at)}`;
  log(refused === null ? `${who} was sent the resume prompt ${what}` : sender.levelled(`${who} could not be prompted ${what}: ${refused}`, refused));
}

/**
 * Whether a resume prompt herdr refuses is sent again (HEY-426): the idle watch tries an idle resume and, unless the run is on its wait, a restart's; the restart's own pass tries a boot's and a background wait's wake. PURE but for the boot's record.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param note The note the resume records.
 */
const isResumeSentAgain = (context: PoolContext, entry: Entry, note: ResumeNote): boolean =>
  note.after === "idle" || note.restart !== undefined || !isOnItsWait(context, entry) || isOwedAfterBoot(context, entry.ticket.key);

/** How long the board waits before it tries again a resume prompt herdr refused. */
const RETRY_REFUSED_MS = 60_000;

/**
 * Whether herdr refused the board's last resume prompt to a run less than {@link RETRY_REFUSED_MS} ago: it is not tried again yet. PURE.
 * @param resume The run's newest resume note, when it has one.
 * @param now The pass's clock, in milliseconds.
 */
const isRefusedJustNow = (resume: ResumeNote | undefined, now: number): boolean => resume?.refused !== undefined && now - resume.at < RETRY_REFUSED_MS;

/**
 * Whether the board's resume of a run counts as its one resume: there is one, and herdr took it. A refused one does not count. PURE.
 * @param resume The run's newest resume note, when it has one.
 */
const isSpentResume = (resume: ResumeNote | undefined): resume is ResumeNote => resume !== undefined && resume.refused === undefined;

/**
 * The idle watch of one running run, on the status this pass read: its idle clock starts when it is first seen idle with no outcome but a `working` note, and stops when it works. Idle for {@link IDLE_RESUME_MS}, it is
 * resumed once; idle as long again after the board's resume, with no outcome written since, its agent is replaced by a fresh one once ({@link freshAgentOnce}, A11-490), and after that it ends `needs-human`, its pane kept. A resume is spent by a newer outcome file, or by the run working on for
 * {@link IDLE_RESUME_MS} after it, so a run that went on is resumed again the next time it sits idle. A resume herdr refused is not one: it is tried again, at most once a minute. A run on a declared wait inside its
 * `until`, or one the board already woke for its wait, with background work running ({@link hasBackgroundWork}), or with a safety prompt's decline it was not yet told of, is not idle.
 * A run frozen for the host's memory can answer nothing, so it is not watched, and its idle clock starts again once it is thawed (HEY-143).
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param seen The names seen so far.
 */
export async function watchIdle(context: PoolContext, entry: Entry, seen: string): Promise<void> {
  const current = context.store.get().entries.find((error) => error.ticket.key === entry.ticket.key);
  if (current === undefined || !isResumable(current)) return;
  if (frozenMatcher(context.settings.stateDir)(current)) return updateEach(context, runMembers(context, current), idleCleared);
  const place = runPlace(context, current);
  const now = context.now();
  if (await reseatLostEnvironment({ ctx: context, current, place, seen, now })) return;
  if (isResumeOver({ entry: current, dir: place.dir, seen, now })) updateEach(context, runMembers(context, current), dropResume);
  if (isNotIdle({ ctx: context, entry: current, dir: place.dir, seen })) return updateEach(context, runMembers(context, current), idleCleared);
  if (seen !== "idle" && seen !== "done") return;
  await idleTail({ ctx: context, current, place, now });
}

/**
 * A run noted as lacking its environment while it works, now at a prompt: started again with the environment ({@link resumeOrReseat}) when nothing runs in its pane, and left to the
 * watch's rest when it works. Answers whether the watch is done with the run: it was started again, or it stopped being resumable while the pane was read.
 * @param pr the pool, the run, its place, the status this pass read and the pass's clock
 */
async function reseatLostEnvironment(pr: ReseatPr): Promise<boolean> {
  const { ctx: context, current, place, seen } = pr;
  if (!isLostEnvironmentAtPrompt({ ctx: context, entry: current, dir: place.dir, seen }) || isOwed(context, current)) return false;
  const busy = await hasBackgroundWork(context, current, () => readScreen(context, place));
  if (!isStillResumable(context, current)) return true;
  if (busy) return false;
  context.envLost.delete(place.name);
  await resumeOrReseat({ ctx: context, entry: current, place, note: { at: pr.now, after: "restart" } });
  return true;
}

/**
 * The idle tail of the watch: the run's idle clock starts when it has none, and the run is due for its resume when it sat idle long enough and neither a newer outcome
 * nor a resume herdr refused stands against it ({@link resumeIdleRun} does the rest).
 * @param pr the pool, the run, its place and the pass's clock
 */
async function idleTail(pr: IdleTailPr): Promise<void> {
  const { ctx: context, current, now } = pr;
  const since = current.idleSince ?? now;
  if (current.idleSince === undefined) updateEach(context, runMembers(context, current), idleFrom(since));
  const resume = context.store.get().entries.find((error) => error.ticket.key === current.ticket.key)?.resume;
  const isSpent = isSpentResume(resume);
  const from = Math.max(since, isSpent ? resume.at : 0);
  if (now - from < IDLE_RESUME_MS || isRefusedJustNow(resume, now)) return;
  await resumeIdleRun(pr, since, resume);
}

/**
 * The idle run that is due: its background work is marked or unmarked, it is left alone when any runs, resumed once when no resume is spent, and ended `needs-human` when the
 * fresh agent also failed to start it ({@link freshAgentOnce}, A11-490). The transcript and the pane were read without holding the loop (A11-282): the run may have ended or been stopped meanwhile.
 * @param pr the pool, the run, its place and the pass's clock
 * @param since the start of its idle clock
 * @param resume its newest resume note, when the board has one
 */
async function resumeIdleRun(pr: IdleTailPr, since: number, resume: ResumeNote | undefined): Promise<void> {
  const { ctx: context, current, place, now } = pr;
  const isSpent = isSpentResume(resume);
  const background = await hasIdleBackgroundWork(context, current, resume);
  if (!isStillResumable(context, current) || !isStillIdleSince(context, current, since)) return;
  updateEach(context, runMembers(context, current), background ? markBackground : unmarkBackground);
  if (background || await onResumeMenu(context, current, place) || !isStillResumable(context, current)) return;
  if (!isSpent) return resumeOrReseat({ ctx: context, entry: current, place, note: { at: now, after: "idle", idleSince: since } });
  if (freshAgentOnce(context, current, { site: "idle-after-resume", why: "it sat idle at a prompt after the board's resume prompt" })) return;
  end(context, current, { kind: "needs-human", reason: escalationReason(undefined, `idle at a prompt since ${utcClock(since)}; the board's resume prompt at ${utcClock(resume.at)} did not start it`) });
}

/**
 * Whether a run's resume is over: it wrote an outcome after it, or it is working {@link IDLE_RESUME_MS} or more after it. The prompt's own short turn does not spend it.
 * @param pr The arguments of the call.
 */
function isResumeOver(pr: ResumeOverPr): boolean {
  if (pr.entry.resume === undefined) return false;
  const written = outcomeWrittenAt(pr.dir);
  return (written !== null && written > pr.entry.resume.at) || (pr.seen === "working" && pr.now - pr.entry.resume.at >= IDLE_RESUME_MS);
}

/**
 * When the run's outcome file was last written, or null when it has none.
 * @param directory The run's folder.
 */
function outcomeWrittenAt(directory: string): number | null {
  const path = join(directory, OUTCOME_FILE);
  return existsSync(path) ? statSync(path).mtimeMs : null;
}

/**
 * Whether the run of `entry` has background work running: what its transcript, found through `context`, shows (`over`, or `live` until {@link transcriptLiveUntil}), else what its pane shows, which
 * `screen` gives and is not asked for while the transcript answers. A pane that cannot be read shows none.
 */
async function hasBackgroundWork(context: PoolContext, entry: Entry, screen: ScreenRead): Promise<boolean> {
  const transcript = await transcriptBackground(context, entry);
  if (transcript === "over") return false;
  if (transcript === "live" && context.now() < transcriptLiveUntil(entry)) return true;
  return doesScreenShowBackground(await screen());
}

/**
 * Until when a transcript's `live` keeps a run waiting: the deadline of its `working` note, as the stall watch and the card say it, or, with no note, {@link BACKGROUND_WAIT_MS} after `idleSince`, the
 * start of its idle clock; with no clock yet, no end. Work of an earlier Claude process is not `live` once the board can read the current process's start time
 * ({@link transcriptBackground}); where it cannot, a shell or agent whose end notice never reached the file stays `live`, and this is the only bound. PURE.
 */
export function transcriptLiveUntil({ working, idleSince }: Pick<Entry, "working" | "idleSince">): number {
  if (working !== undefined) return deadlineOf(working);
  return idleSince === undefined ? Infinity : idleSince + BACKGROUND_WAIT_MS;
}

/** Whether the pane text `screen` counts background work; a pane that could not be read shows none. PURE. */
const doesScreenShowBackground = (screen: string | null): boolean => screen !== null && isBackgroundShown(screen);

/**
 * Whether the idle watch finds background work for the run of `entry`, read through `context`. A restart's prompt that herdr refused (`resume`) is still owed, and the restart may have killed work the
 * transcript goes on showing as `live`, so the pane alone answers then.
 */
async function hasIdleBackgroundWork(context: PoolContext, entry: Entry, resume: ResumeNote | undefined): Promise<boolean> {
  const screen = () => readScreen(context, runPlace(context, entry));
  const isOwed = resume?.after === "restart" && resume.refused !== undefined;
  return isOwed ? doesScreenShowBackground(await screen()) : hasBackgroundWork(context, entry, screen);
}

/** A run first seen idle at a prompt: its idle clock starts at `since`. PURE. */
const idleFrom = (since: number) => (queue: Queue, key: string): Queue => replace(queue, key, (entry) => ({ ...entry, idleSince: since }));

/**
 * A run seen working, waiting, or answered by a person (HEY-5), has no idle clock. Written only when it had one. PURE.
 * @param queue The queue as the store holds it.
 * @param key The ticket's key.
 */
export const idleCleared = (queue: Queue, key: string): Queue => replace(queue, key, (entry) => entry.idleSince === undefined ? entry : withoutKeys(entry, "idleSince", "idleBackground"));

/** An idle run with background work running: kept on the run, so `needs_attention` does not list it as idle (HEY-5). Written only when it was not marked: `queue` with the run of `key` so marked. PURE. */
const markBackground = (queue: Queue, key: string): Queue => replace(queue, key, (entry) => (entry.idleBackground === true ? entry : { ...entry, idleBackground: true }));

/** An idle run with no background work now. Written only when it was marked: `queue` with the run of `key` so unmarked. PURE. */
const unmarkBackground = (queue: Queue, key: string): Queue => replace(queue, key, (entry) => (entry.idleBackground === true ? withoutKeys(entry, "idleBackground") : entry));

/**
 * A run's resume is over ({@link isResumeOver}): it is spent, and its card no longer says it. PURE.
 * @param queue The queue as the store holds it.
 * @param key The ticket's key.
 */
const dropResume = (queue: Queue, key: string): Queue => replace(queue, key, (entry) => withoutKeys(entry, "resume"));
