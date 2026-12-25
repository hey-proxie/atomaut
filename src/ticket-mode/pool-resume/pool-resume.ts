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
 * judges each by the restart that owes it, not by its own start. After a boot a run's own background shells are gone, so only a declared wait on something outside the host keeps it waiting.
 * The look at the reviewers such a restart took is owed the same way, until it ends (HEY-382).
 *
 * A PANE THAT LOST THE RUN'S ENVIRONMENT IS STARTED AGAIN BEFORE IT IS PROMPTED (A11-279). herdr restores a pane's directory and session, not the `--env` the board gave `workspace create`, and a prompt cannot give a running Claude its
 * `ATOMAUT_TICKET`. So a run about to be resumed has its Claude process's environment read ({@link lostEnvironment}); one that lacks a key of {@link runEnvOf} is queued for `reseatRuns` (pool-reseat.ts), which starts it again
 * in the same folder with `--resume` and the resume prompt. A run that is working is only noted, and started again when its agent first sits at a prompt. A read that fails leaves the run alone.
 *
 * AN IDLE RUN IS NEVER SHOWN AS RUNNING. A running run whose agent has sat idle for {@link IDLE_RESUME_MS} with no outcome but a `working` note is resumed once, and its card says since when. Still idle as long
 * again after that, it ends `needs-human` with its pane kept, so the chairman's session can answer it there. A run on a declared wait still inside its `until`, or with background work running ({@link hasBackgroundWork}), is waiting, not idle; one the board already woke for its wait keeps A11-245's one wake and its stall.
 */
import { frozenMatcher } from "../host-pressure/relief.ts";
import { statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { IDLE_RESUME_MS } from "../background-work/idle-limit.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { type RunPlace } from "../pool/pool-paths.ts";
import { log, runMembers, runPlace, updateEach } from "../pool/pool-state.ts";
import { end } from "../pool-settle/pool-settle.ts";
import { freshAgentOnce } from "./pool-fresh-agent.ts";
import { untoldDecline } from "./pool-decline.ts";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";
import { replace, type Entry, type Queue, type ResumeNote } from "../queue/queue-entries-and-outcomes.ts";
import { paneShowsBackground } from "../background-work/background-work.ts";
import { transcriptBackground } from "../background-work/transcript-background.ts";
import { BACKGROUND_WAIT_MS, deadlineOf } from "../wait-on/wait-note.ts";
import { subjectOf } from "../wait-on/wait-types.ts";
import { escalationReason } from "../decisions/escalation.ts";
import { restartReviewersAfter } from "../reviewer-after-restart/restart-reviewers.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { readRestartOwed, readRestartRecord, restartsPath, settleOwed, settleResumed, settleReviewerLook, settleRun, type Restart, type RestartRead } from "./restart-reading.ts";
import { lostEnvironment, noteLostEnvironment } from "./lost-environment.ts";
import { outsideWaitAnswer } from "./outside-wait.ts";
import { awaitsOutcome } from "./awaits-outcome.ts";
import { judgedBy, refusedSince, restartable, resumedSince, stillOwed, type OwedRun } from "./owed-runs.ts";

export { IDLE_RESUME_MS };
export { LIVE_RESTART_READS, RESTARTS_FILE, readRestart, type Restart, type RestartReads } from "./restart-reading.ts";
import { readScreen, sendToAgentAsync } from "./agent-pane.ts";
export { agentTargetAsync, readScreen, sendToAgentAsync } from "./agent-pane.ts";
export { reseatMoved } from "./moved-workspaces.ts";


/** The one line the board sends a run a restart or an idle spell left at a prompt. One line, as the board's other prompts are: a new line typed into a pane would submit it early. */
export const RESUME_PROMPT = "The agents host, herdr or the board restarted while you were working, or you have been idle at a prompt, so your last command may have been interrupted. "
  + "Check your worktree (`git status`, `git log -3`) and your background jobs, re-run whatever was interrupted, re-check anything you were waiting on (a fleet job, a CI run, a pull request), "
  + "and carry on with your plan. Write your outcome as usual when you finish.";

/** What the pane of an interrupted Claude Code session shows: `Interrupted · What should Claude do instead?`. */
const INTERRUPTED = "Interrupted";



/**
 * A time as the board's log and its stored reasons say it: `15:22Z`, UTC. PURE.
 * @param at The moment of the note.
 */
export const utcClock = (at: number): string => `${new Date(at).toISOString().slice(11, 16)}Z`;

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
const resumable = (entry: Entry): boolean => entry.phase === "running" && entry.talk !== true;

/**
 * Whether the run of `entry` is still one the board may resume, in the queue as it is now: a pane was read meanwhile without holding the loop, and the run may have ended.
 * @param ctx The pool context.
 */
const stillResumable = (ctx: PoolContext, entry: Entry): boolean => {
  const held = ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key);
  return held !== undefined && resumable(held);
};

/** Whether the run of `entry`, as `ctx` holds it now, has the idle clock it had at `since`: a person's typing (HEY-5) clears it while herdr is asked, and the run is then not resumed as well. */
const stillIdleSince = (ctx: PoolContext, entry: Entry, since: number): boolean => ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key)?.idleSince === since;

/**
 * After a restart, every running run whose agent is idle (or done) at a prompt, or whose pane shows it was interrupted, and that has written no outcome but a `working` note, is sent the resume prompt once. A run
 * working, that wrote its outcome, or that has a declined safety prompt it is about to be told of, is left to the watch. A run a boot or a herdr restart owes a resume is looked at on every pass, in this instance
 * or a later one, until it is settled (HEY-357): one on a dialog, or not yet readable, is not lost. A refusal is on the card and in the log. Returns the herdr names of the runs it prompted, which the rest of this
 * pass neither ends for having no outcome nor prompts again: the status it read was taken before the prompt. On an instance's own start herdr kept every session, so a run that is owed nothing, was not
 * interrupted and is waiting (on a declared wait inside its `until`, on background work, or stalled after the board woke it for its wait) is left as it is.
 * No restart and nothing owed, which is nearly every pass, asks herdr nothing and takes no turn of the event loop (A11-282).
 * @param ctx The pool context.
 * @param status The status this pass read, by the pane's name.
 */
export function resumeAfterRestart(ctx: PoolContext, status: ReadonlyMap<string, string>): ReadonlySet<string> | Promise<ReadonlySet<string>> {
  const read = readRestartOwed(ctx);
  if (read instanceof Promise) return read.then((later) => (nothingToDo(later) ? new Set<string>() : afterRestart(ctx, status, later)));
  return nothingToDo(read) ? new Set<string>() : afterRestart(ctx, status, read);
}

/** Whether a pass comes after no `restart` and no run is `owed` one. PURE. */
const nothingToDo = ({ restart, owed }: RestartRead): boolean => restart === null && Object.keys(owed).length === 0;

/**
 * A pass after a restart, or with runs still owed one, on the `status` it read: the reviewers a restart left without a pane are started again (HEY-141, reviewer-after-restart/restart-reviewers.ts), beside the
 * resume of the runs of `ctx` left at a prompt and not waited for, so a slow code host delays no run's prompt. `read` is what this pass read of the restart.
 */
function afterRestart(ctx: PoolContext, status: ReadonlyMap<string, string>, read: RestartRead): Promise<ReadonlySet<string>> {
  const { restart, reviewers } = read;
  if (restart !== null) lookAtReviewers(ctx, restart, reviewers);
  return promptAfter(ctx, status, read);
}

/**
 * Starts the look at the reviewers after `restart`, which settles the look `owed` when it ends. An instance's own start that finds one owed makes it as the boot or herdr restart that owes it: the instance
 * before was replaced while it looked (HEY-382).
 */
function lookAtReviewers(ctx: PoolContext, restart: Restart, owed: OwedRun | undefined): void {
  const resumed = restart === "instance" ? owed : undefined;
  const settle = owed === undefined ? undefined : () => settleReviewerLook(ctx, owed);
  const herdrStartedAt = readRestartRecord(restartsPath(ctx))?.herdrStartedAt ?? null;
  void restartReviewersAfter(ctx, { restart: resumed?.restart ?? restart, herdrStartedAt, resumedAt: resumed?.at, settle });
}

/**
 * Prompts each resumable run in turn, after the owed runs that may no longer be resumed are taken off the record. A run held on the spent allowance is not prompted: the allowance watch tells it to carry on once
 * its reset has passed (A11-434), and a prompt before then is refused again, one after it would be a second.
 * @param ctx The pool context.
 * @param status The status this pass read, by the pane's name.
 * @param read The restart this pass is after, and the runs owed one.
 */
async function promptAfter(ctx: PoolContext, status: ReadonlyMap<string, string>, read: RestartRead): Promise<ReadonlySet<string>> {
  const prompted = new Set<string>();
  const { entries } = ctx.store.get();
  settleOwed(ctx, Object.entries(read.owed).filter(([key, owed]) => !stillOwed(entries.find((e) => e.ticket.key === key), owed)).map(([key]) => key));
  for (const listed of entries.filter(restartable)) {
    await promptOne({ ctx, status, read, listed, prompted });
  }
  return prompted;
}

/** What one run's restart prompt runs over: the pool, the status this pass read, the restart and the owed runs, the listed run and the runs prompted so far. */
type PromptOnePr = Readonly<{ ctx: PoolContext; status: ReadonlyMap<string, string>; read: RestartRead; listed: Entry; prompted: Set<string>; }>;

/**
 * One run the restart prompts, or leaves alone: it is taken as the queue holds it now, settled when the restart has nothing left to do for it, and otherwise looked at ({@link lookAtRun}). A run already prompted
 * in this pass is not prompted again, and one herdr refused a boot's prompt is left for a minute, counted with the prompted so the watch does not end it meanwhile for having no outcome.
 * @param pr the pool, the status this pass read, the restart, the listed run and the runs prompted so far
 */
async function promptOne(pr: PromptOnePr): Promise<void> {
  const { ctx, read, listed, prompted } = pr;
  if (!stillResumable(ctx, listed)) return;
  const entry = ctx.store.get().entries.find((e) => e.ticket.key === listed.ticket.key)!;
  const judged = judgedBy(read, entry);
  const place = runPlace(ctx, entry);
  if (judged === null || prompted.has(place.name)) return;
  if (dealtWith(ctx, entry, { dir: place.dir, owed: judged.owed })) return settleRun(ctx, entry);
  if (judged.owed !== undefined && refusedSince(entry.resume, judged.owed) && refusedJustNow(entry.resume, ctx.now())) return void prompted.add(place.name);
  await lookAtRun(pr, { entry, place, ...judged });
}

/**
 * Whether the restart has nothing left to do for the run of `entry`, in the folder `dir`: it wrote its outcome, the watch of `ctx` is about to tell it of a decline, or it has had the resume it is `owed`. A herdr
 * restart's refused prompt counts as had: the idle watch tries it again.
 */
function dealtWith(ctx: PoolContext, entry: Entry, { dir, owed }: Readonly<{ dir: string; owed: OwedRun | undefined }>): boolean {
  if (!awaitsOutcome(entry, dir) || untoldDecline(ctx, entry)) return true;
  return owed !== undefined && resumedSince(entry.resume, owed) && !(owed.restart === "boot" && refusedSince(entry.resume, owed));
}

/** Whether the run in `dir` wrote its outcome file after the restart `owed` was read: it has run since, and a prompt would tell it of a restart it is past. */
const writtenSince = (dir: string, owed: OwedRun | undefined): boolean => owed !== undefined && (outcomeWrittenAt(dir) ?? 0) > owed.at;

/** The run {@link lookAtRun} looks at, as the queue holds it now, with its place, the restart it is judged by and what it is owed. */
type JudgedRun = Readonly<{ entry: Entry; place: RunPlace; restart: Restart; owed?: OwedRun }>;

/**
 * A run the restart still has something to do for (`run`, on the pool, status and prompted runs of `pr`): told of a lost environment when it works, or has worked since the restart ({@link writtenSince}), and
 * prompted when it sits at a prompt ({@link atPrompt}).
 */
async function lookAtRun(pr: PromptOnePr, run: JudgedRun): Promise<void> {
  const { ctx, status } = pr;
  const { entry, place, owed } = run;
  const seen = status.get(place.name);
  if (seen !== "working" && !writtenSince(place.dir, owed)) return promptIfAtPrompt(pr, run, seen);
  await noteLostEnvironment(ctx, entry, place);
  settleRun(ctx, entry);
}

/** The run `run` of {@link lookAtRun} that is not working, seen as `seen`: prompted or queued to be started again when it is at a prompt, and settled when it is left on its wait, on the pool and prompted runs of `pr`. */
async function promptIfAtPrompt(pr: PromptOnePr, run: JudgedRun, seen: string | undefined): Promise<void> {
  const { ctx, prompted } = pr;
  const { entry, place, restart, owed } = run;
  const answer = await atPrompt({ ctx, restart, entry, place, seen, owedAt: owed?.at });
  if (answer === "waits") return settleRun(ctx, entry);
  if (answer !== "prompt") return;
  prompted.add(place.name);
  await resumeOrReseat({ ctx, entry, place, note: { at: ctx.now(), after: "restart" } });
  if (!ctx.reseating.has(place.name)) settleResumed(ctx, entry.ticket.key);
}

/** What the at-a-prompt question runs over: the pool, the restart, the run, its place and the status this pass read for it. */
type PromptAtPr = Readonly<{ ctx: PoolContext; restart: Restart; entry: Entry; place: RunPlace; seen: string | undefined; owedAt: number | undefined; }>;

/** What a restart does with a run now: it prompts it, it leaves it on its wait, or it cannot tell yet (not at a prompt, or gone meanwhile). */
type AtPrompt = "prompt" | "waits" | "not-yet";

/**
 * Whether the run of `entry` at `place`, seen as `seen` this pass, is at a prompt the restart resumes: one that sits (idle or done), or one whose pane says it was
 * interrupted. A working one, or one on a dialog, is not; an instance restart does not prompt a run kept waiting on its own wait, nor a boot one waiting on something outside the host ({@link outsideWaitAnswer});
 * and a run that stopped being resumable while the screen was read is not prompted. An `unknown` agent, which herdr may not read for an interrupted session, is resumed when its pane says it was interrupted.
 * @param pr the pool, the restart, the run, its place and the status this pass read for it
 */
async function atPrompt(pr: PromptAtPr): Promise<AtPrompt> {
  const { ctx, entry, place, seen } = pr;
  const sitting = seen === "idle" || seen === "done";
  if (!sitting && seen !== "unknown") return "not-yet";
  const screen = await readScreen(ctx, place);
  const interrupted = screen?.includes(INTERRUPTED) === true;
  if (!sitting && !interrupted) return "not-yet";
  const left = interrupted ? null : await leftOnItsWait(pr, screen);
  if (left !== null) return left;
  return stillResumable(ctx, entry) ? "prompt" : "not-yet";
}

/**
 * What the restart of `pr` answers for its run, at a prompt and not interrupted, when it leaves it unprompted, or null when it is to be prompted: an instance's own start leaves a run kept waiting
 * ({@link keptWaiting}, over the `screen` already read), a boot one waiting outside the host ({@link outsideWaitAnswer}). A herdr restart leaves none.
 */
async function leftOnItsWait(pr: PromptAtPr, screen: string | null): Promise<"waits" | "not-yet" | null> {
  const { ctx, restart, entry } = pr;
  if (restart === "instance") return await keptWaiting(ctx, entry, screen) ? "waits" : null;
  return restart === "boot" ? outsideWaitAnswer(ctx, pr) : null;
}

/** Whether the run of `entry` in `ctx`, which an instance's restart did not interrupt, is waiting, not stuck: on its wait ({@link onItsWait}), or on background work ({@link hasBackgroundWork}, over the `screen` already read). */
const keptWaiting = async (ctx: PoolContext, entry: Entry, screen: string | null): Promise<boolean> => onItsWait(ctx, entry) || hasBackgroundWork(ctx, entry, () => screen);

/**
 * Whether a run is on its declared wait: still inside its `until`, or stalled after the board woke it for it. That wake is A11-245's one prompt, after which the card says the run is stalled on the wait: a second
 * prompt would undo its "once".
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 */
const onItsWait = (ctx: PoolContext, entry: Entry): boolean => waitsInside(ctx, entry) || entry.working?.woke !== undefined;

/**
 * Whether a run's `working` note names a wait still inside its `until`: the run is waiting on it, not idle.
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 */
const waitsInside = (ctx: PoolContext, entry: Entry): boolean => {
  const note = entry.working;
  return note !== undefined && (note.waits !== undefined || note.waitingOn !== undefined) && ctx.now() < deadlineOf(note);
};

/** What the idle watch's checks on a run run over: the pool, the run, its folder and the status this pass read for it. */
type WatchedRun = Readonly<{ ctx: PoolContext; entry: Entry; dir: string; seen: string }>;

/**
 * Whether the idle watch leaves a run alone: it works, it wrote an outcome other than `working`, it is on its wait ({@link onItsWait}), or it has a decline it was not yet told of.
 * @param pr The arguments of the call.
 */
const notIdle = (pr: WatchedRun): boolean =>
  pr.seen === "working" || !awaitsOutcome(pr.entry, pr.dir) || onItsWait(pr.ctx, pr.entry) || untoldDecline(pr.ctx, pr.entry);

/**
 * Whether a run noted as lacking its environment while it worked now sits at a prompt with nothing to tell it first: it is started again with the environment ({@link watchIdle}), unless it has background work running ({@link hasBackgroundWork}), which a new Claude would end.
 * @param pr The arguments of the call.
 */
const lostEnvironmentAtPrompt = (pr: WatchedRun): boolean =>
  pr.ctx.envLost.has(runPlace(pr.ctx, pr.entry).name) && (pr.seen === "idle" || pr.seen === "done") && awaitsOutcome(pr.entry, pr.dir) && !untoldDecline(pr.ctx, pr.entry);

/**
 * Resume a run at a prompt: send it the resume prompt where it is, or, when its pane lacks the environment the board set at start ({@link lostEnvironment}), queue it for `reseatRuns`, which starts it again with the
 * environment and the prompt. A run restarted is not prompted twice. The environment was read without holding the loop: a run stopped meanwhile is neither prompted nor started again.
 * @param pr the pool, the run, its place and the note the resume records
 */
async function resumeOrReseat(pr: ResumeOrReseatPr): Promise<void> {
  const { ctx, entry, place, note } = pr;
  const lost = await lostEnvironment(ctx, entry, place);
  if (!stillResumable(ctx, entry)) return;
  if (lost.length === 0) return resumeRun(ctx, entry, { place, note });
  ctx.envLost.delete(place.name);
  ctx.reseating.set(place.name, { key: entry.ticket.key, note });
  log(`${entry.batch ?? entry.ticket.key}'s pane lost ${lost.join(", ")}, so it is started again with them before it is resumed`);
}

/** What {@link resumeOrReseat} runs over: the pool, the run, its place and the note the resume records. */
type ResumeOrReseatPr = Readonly<{ ctx: PoolContext; entry: Entry; place: RunPlace; note: ResumeNote }>;

/**
 * Send a run the resume prompt and record it on its card: the time, why, and herdr's refusal when it would not take it.
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 * @param given The run's place and the note the resume records.
 * @param given.place The run's place.
 * @param given.note The note the resume records.
 */
export async function resumeRun(ctx: PoolContext, entry: Entry, given: { place: RunPlace; note: ResumeNote }): Promise<void> {
  const { place, note } = given;
  const who = entry.batch ?? entry.ticket.key;
  const refused = await sendToAgentAsync(ctx, place, resumePrompt(entry));
  updateEach(ctx, runMembers(ctx, entry), (queue, key) => recordResume(queue, key, refused === null ? note : { ...note, refused }));
  const what = note.after === "restart" ? `after a restart at ${utcClock(note.at)}` : `idle since ${utcClock(note.idleSince ?? note.at)}, at ${utcClock(note.at)}`;
  log(refused === null ? `${who} was sent the resume prompt ${what}` : `${who} could not be prompted ${what}: ${refused}`);
}

/**
 * The resume prompt, with the declared wait a run's `working` note names, so a restart sends it to check that wait again before it declares it again. PURE.
 * @param entry The run's queue entry.
 */
export function resumePrompt(entry: Entry): string {
  const note = entry.working;
  const waits = note?.waits?.map(subjectOf).join(", ") ?? note?.waitingOn;
  return waits === undefined ? RESUME_PROMPT : `${RESUME_PROMPT} You declared a wait on: ${waits}. Check each again before you declare it again.`;
}

/** How long the board waits before it tries again a resume prompt herdr refused. */
const RETRY_REFUSED_MS = 60_000;

/**
 * Whether herdr refused the board's last resume prompt to a run less than {@link RETRY_REFUSED_MS} ago: it is not tried again yet. PURE.
 * @param resume The run's newest resume note, when it has one.
 * @param now The pass's clock, in milliseconds.
 */
const refusedJustNow = (resume: ResumeNote | undefined, now: number): boolean => resume?.refused !== undefined && now - resume.at < RETRY_REFUSED_MS;

/**
 * Whether the board's resume of a run counts as its one resume: there is one, and herdr took it. A refused one does not count. PURE.
 * @param resume The run's newest resume note, when it has one.
 */
const spentResume = (resume: ResumeNote | undefined): resume is ResumeNote => resume !== undefined && resume.refused === undefined;

/**
 * The idle watch of one running run, on the status this pass read: its idle clock starts when it is first seen idle with no outcome but a `working` note, and stops when it works. Idle for {@link IDLE_RESUME_MS}, it is
 * resumed once; idle as long again after the board's resume, with no outcome written since, its agent is replaced by a fresh one once ({@link freshAgentOnce}, A11-490), and after that it ends `needs-human`, its pane kept. A resume is spent by a newer outcome file, or by the run working on for
 * {@link IDLE_RESUME_MS} after it, so a run that went on is resumed again the next time it sits idle. A resume herdr refused is not one: it is tried again, at most once a minute. A run on a declared wait inside its
 * `until`, or one the board already woke for its wait, with background work running ({@link hasBackgroundWork}), or with a safety prompt's decline it was not yet told of, is not idle.
 * A run frozen for the host's memory can answer nothing, so it is not watched, and its idle clock starts again once it is thawed (HEY-143).
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 * @param seen The names seen so far.
 */
export async function watchIdle(ctx: PoolContext, entry: Entry, seen: string): Promise<void> {
  const current = ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key);
  if (current === undefined || !resumable(current)) return;
  if (frozenMatcher(ctx.settings.stateDir)(current)) return updateEach(ctx, runMembers(ctx, current), idleCleared);
  const place = runPlace(ctx, current);
  const now = ctx.now();
  if (await reseatLostEnvironment({ ctx, current, place, seen, now })) return;
  if (resumeOver({ entry: current, dir: place.dir, seen, now })) updateEach(ctx, runMembers(ctx, current), dropResume);
  if (notIdle({ ctx, entry: current, dir: place.dir, seen })) return updateEach(ctx, runMembers(ctx, current), idleCleared);
  if (seen !== "idle" && seen !== "done") return;
  await idleTail({ ctx, current, place, now });
}

/** What the lost-environment re-seat of the idle watch runs over: the pool, the run it watched, its place, the status this pass read and the pass's clock. */
type ReseatPr = Readonly<{ ctx: PoolContext; current: Entry; place: RunPlace; seen: string; now: number; }>;

/**
 * A run noted as lacking its environment while it works, now at a prompt: started again with the environment ({@link resumeOrReseat}) when nothing runs in its pane, and left to the
 * watch's rest when it works. Answers whether the watch is done with the run: it was started again, or it stopped being resumable while the pane was read.
 * @param pr the pool, the run, its place, the status this pass read and the pass's clock
 */
async function reseatLostEnvironment(pr: ReseatPr): Promise<boolean> {
  const { ctx, current, place, seen } = pr;
  if (!lostEnvironmentAtPrompt({ ctx, entry: current, dir: place.dir, seen })) return false;
  const busy = await hasBackgroundWork(ctx, current, () => readScreen(ctx, place));
  if (!stillResumable(ctx, current)) return true;
  if (busy) return false;
  ctx.envLost.delete(place.name);
  await resumeOrReseat({ ctx, entry: current, place, note: { at: pr.now, after: "restart" } });
  return true;
}

/** What the idle tail of the watch runs over: the pool, the run it watched, its place and the pass's clock. */
type IdleTailPr = Readonly<{ ctx: PoolContext; current: Entry; place: RunPlace; now: number; }>;

/**
 * The idle tail of the watch: the run's idle clock starts when it has none, and the run is due for its resume when it sat idle long enough and neither a newer outcome
 * nor a resume herdr refused stands against it ({@link resumeIdleRun} does the rest).
 * @param pr the pool, the run, its place and the pass's clock
 */
async function idleTail(pr: IdleTailPr): Promise<void> {
  const { ctx, current, now } = pr;
  const since = current.idleSince ?? now;
  if (current.idleSince === undefined) updateEach(ctx, runMembers(ctx, current), idleFrom(since));
  const resume = ctx.store.get().entries.find((e) => e.ticket.key === current.ticket.key)?.resume;
  const spent = spentResume(resume);
  const from = Math.max(since, spent ? resume.at : 0);
  if (now - from < IDLE_RESUME_MS || refusedJustNow(resume, now)) return;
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
  const { ctx, current, place, now } = pr;
  const spent = spentResume(resume);
  const background = await hasIdleBackgroundWork(ctx, current, resume);
  if (!stillResumable(ctx, current) || !stillIdleSince(ctx, current, since)) return;
  updateEach(ctx, runMembers(ctx, current), background ? markBackground : unmarkBackground);
  if (background) return;
  if (!spent) return resumeOrReseat({ ctx, entry: current, place, note: { at: now, after: "idle", idleSince: since } });
  if (freshAgentOnce(ctx, current, { site: "idle-after-resume", why: "it sat idle at a prompt after the board's resume prompt" })) return;
  end(ctx, current, { kind: "needs-human", reason: escalationReason(undefined, `idle at a prompt since ${utcClock(since)}; the board's resume prompt at ${utcClock(resume.at)} did not start it`) });
}

/** What {@link resumeOver} runs over: the pool's run, its folder, the status this pass read and the pass's clock. */
type ResumeOverPr = Readonly<{ entry: Entry; dir: string; seen: string; now: number }>;

/**
 * Whether a run's resume is over: it wrote an outcome after it, or it is working {@link IDLE_RESUME_MS} or more after it. The prompt's own short turn does not spend it.
 * @param pr The arguments of the call.
 */
function resumeOver(pr: ResumeOverPr): boolean {
  if (pr.entry.resume === undefined) return false;
  const written = outcomeWrittenAt(pr.dir);
  return (written !== null && written > pr.entry.resume.at) || (pr.seen === "working" && pr.now - pr.entry.resume.at >= IDLE_RESUME_MS);
}

/**
 * When the run's outcome file was last written, or null when it has none.
 * @param dir The run's folder.
 */
function outcomeWrittenAt(dir: string): number | null {
  const path = join(dir, OUTCOME_FILE);
  return existsSync(path) ? statSync(path).mtimeMs : null;
}

/**
 * Whether the run of `entry` has background work running: what its transcript, found through `ctx`, shows (`over`, or `live` until {@link transcriptLiveUntil}), else what its pane shows, which
 * `screen` gives and is not asked for while the transcript answers. A pane that cannot be read shows none.
 */
async function hasBackgroundWork(ctx: PoolContext, entry: Entry, screen: () => string | null | Promise<string | null>): Promise<boolean> {
  const transcript = await transcriptBackground(ctx, entry);
  if (transcript === "over") return false;
  if (transcript === "live" && ctx.now() < transcriptLiveUntil(entry)) return true;
  return screenShowsBackground(await screen());
}

/**
 * Until when a transcript's `live` keeps a run waiting: the deadline of its `working` note, as the stall watch and the card say it, or, with no note, {@link BACKGROUND_WAIT_MS} after `idleSince`, the
 * start of its idle clock; with no clock yet, no end. Work of an earlier Claude process is not `live` once the board can read the current process's start time
 * ({@link transcriptBackground}); where it cannot, a shell or agent whose end notice never reached the file stays `live`, and this is the only bound. PURE.
 */
export function transcriptLiveUntil({ working, idleSince }: Pick<Entry, "working" | "idleSince">): number {
  if (working !== undefined) return deadlineOf(working);
  return idleSince === undefined ? Number.POSITIVE_INFINITY : idleSince + BACKGROUND_WAIT_MS;
}

/** Whether the pane text `screen` counts background work; a pane that could not be read shows none. PURE. */
const screenShowsBackground = (screen: string | null): boolean => screen !== null && paneShowsBackground(screen);

/**
 * Whether the idle watch finds background work for the run of `entry`, read through `ctx`. A restart's prompt that herdr refused (`resume`) is still owed, and the restart may have killed work the
 * transcript goes on showing as `live`, so the pane alone answers then.
 */
async function hasIdleBackgroundWork(ctx: PoolContext, entry: Entry, resume: ResumeNote | undefined): Promise<boolean> {
  const screen = () => readScreen(ctx, runPlace(ctx, entry));
  const owed = resume?.after === "restart" && resume.refused !== undefined;
  return owed ? screenShowsBackground(await screen()) : hasBackgroundWork(ctx, entry, screen);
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
 * A run's resume is over ({@link resumeOver}): it is spent, and its card no longer says it. PURE.
 * @param queue The queue as the store holds it.
 * @param key The ticket's key.
 */
const dropResume = (queue: Queue, key: string): Queue => replace(queue, key, (entry) => withoutKeys(entry, "resume"));
