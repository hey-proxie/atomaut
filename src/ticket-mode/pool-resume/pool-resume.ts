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


 */
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

import { IDLE_RESUME_MS } from "../background-work/idle-limit.ts";
import { frozenMatcher } from "../host-pressure/relief.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { runMembers, runPlace, updateEach } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";
import { isAwaitingOutcome } from "./awaits-outcome.ts";
import { noteLostEnvironment } from "./lost-environment.ts";
import { lookAtReviewers } from "./owed-look.ts";
import { hasRefusedSince, hasResumedSince, isRestartable, isStillOwed, isTriedAgain, judgedBy } from "./owed-runs.ts";
import type { OwedRun, RestartRead } from "./owed-runs.types.ts";
import { isUntoldDecline } from "./pool-decline.ts";
import type { JudgedRun, PromptOnePr, ResumeOverPr, RunFolderAndOwed } from "./pool-resume.types.ts";
import { dropResume, idleCleared, idleTail, isNotIdle, reseatLostEnvironment } from "./pool-resume/idle-resume.ts";
import { atPrompt } from "./pool-resume/restart-prompt.ts";
import { isRefusedJustNow, isResumable, resumeOrReseat } from "./pool-resume/send-resume.ts";
import { readRestartOwed, settleOwed, settleResumed, settleRun } from "./restart-reading.ts";
import { noteWorkingOnce, staysOwed, wakeOf } from "./restart-wake.ts";
import { MENU_WATCH_MS, watchBoardRunMenus, watchForResumeMenu } from "./resume-menu.ts";
export { IDLE_RESUME_MS } from "../background-work/idle-limit.ts";
export { agentTargetAsync, offerToAgentAsync, readScreen, sendToAgentAsync, SENT_AGAIN, SENT_ONCE } from "./agent-pane.ts";
export { reseatMoved } from "./moved-workspaces.ts";
export { LIVE_RESTART_READS, readRestart, RESTARTS_FILE } from "./restart-reading.ts";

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
