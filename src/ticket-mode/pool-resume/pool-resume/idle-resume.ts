// @ts-check
/**
 * The idle watch's resume of a run that sits at a prompt with no outcome, and the queue changes that keep its idle clock.
 *
 * AN IDLE RUN IS NEVER SHOWN AS RUNNING. A running run whose agent has sat idle for {@link IDLE_RESUME_MS} with no outcome but a `working` note is resumed once, and its card says since when. Still idle as long
 * again after that, it ends `needs-human` with its pane kept, so the chairman's session can answer it there. A run on a declared wait still inside its `until`, or with background work running ({@link hasBackgroundWork}), is waiting, not idle; one the board already woke for its wait keeps A11-245's one wake and its stall.
 */
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { IDLE_RESUME_MS } from "../../background-work/idle-limit.ts";
import { escalationReason } from "../../decisions/escalation.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { runMembers, runPlace, updateEach } from "../../pool/pool-state.ts";
import { end } from "../../pool-settle/pool-settle.ts";
import type { Entry, Queue, ResumeNote } from "../../queue/queue-entries-and-outcomes.ts";
import { replace } from "../../queue/queue-entries-and-outcomes.ts";
import { readScreen } from "../agent-pane.ts";
import { isAwaitingOutcome } from "../awaits-outcome.ts";
import { isUntoldDecline } from "../pool-decline.ts";
import { freshAgentOnce } from "../pool-fresh-agent.ts";
import type { IdleTailPr, ReseatPr, WatchedRun } from "../pool-resume.types.ts";
import { isOwed, wakeStillOwed } from "../restart-wake.ts";
import { onResumeMenu } from "../resume-menu.ts";
import { utcClock } from "../resume-prompt.ts";
import { hasBackgroundWork, hasIdleBackgroundWork, isOnItsWait } from "./run-waiting.ts";
import { isRefusedJustNow, isStillResumable, resumeOrReseat } from "./send-resume.ts";

/** Whether the run of `entry`, as `context` holds it now, has the idle clock it had at `since`: a person's typing (HEY-5) clears it while herdr is asked, and the run is then not resumed as well. */
const isStillIdleSince = (context: PoolContext, entry: Entry, since: number): boolean => context.store.get().entries.find((error) => error.ticket.key === entry.ticket.key)?.idleSince === since;

/**
 * Whether the idle watch leaves a run alone: it works, it wrote an outcome other than `working`, it is on its wait ({@link isOnItsWait}), it has a decline it was not yet told of, or a refused wake the restart's own pass tries again.
 * @param pr The arguments of the call.
 */
export const isNotIdle = (pr: WatchedRun): boolean =>
  pr.seen === "working" || !isAwaitingOutcome(pr.entry, pr.dir) || isOnItsWait(pr.ctx, pr.entry) || isUntoldDecline(pr.ctx, pr.entry) || wakeStillOwed(pr.ctx, pr.entry);

/**
 * Whether a run noted as lacking its environment while it worked now sits at a prompt with nothing to tell it first: it is started again with the environment ({@link watchIdle}), unless it has background work running ({@link hasBackgroundWork}), which a new Claude would end.
 * @param pr The arguments of the call.
 */
const isLostEnvironmentAtPrompt = (pr: WatchedRun): boolean =>
  pr.ctx.envLost.has(runPlace(pr.ctx, pr.entry).name) && (pr.seen === "idle" || pr.seen === "done") && isAwaitingOutcome(pr.entry, pr.dir) && !isUntoldDecline(pr.ctx, pr.entry);

/**
 * Whether the board's resume of a run counts as its one resume: there is one, and herdr took it. A refused one does not count. PURE.
 * @param resume The run's newest resume note, when it has one.
 */
const isSpentResume = (resume: ResumeNote | undefined): resume is ResumeNote => resume !== undefined && resume.refused === undefined;

/**
 * A run noted as lacking its environment while it works, now at a prompt: started again with the environment ({@link resumeOrReseat}) when nothing runs in its pane, and left to the
 * watch's rest when it works. Answers whether the watch is done with the run: it was started again, or it stopped being resumable while the pane was read.
 * @param pr the pool, the run, its place, the status this pass read and the pass's clock
 */
export async function reseatLostEnvironment(pr: ReseatPr): Promise<boolean> {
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
export async function idleTail(pr: IdleTailPr): Promise<void> {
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
export const dropResume = (queue: Queue, key: string): Queue => replace(queue, key, (entry) => withoutKeys(entry, "resume"));
