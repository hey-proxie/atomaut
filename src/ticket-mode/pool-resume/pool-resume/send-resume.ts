// @ts-check
/**
 * Sending a run the resume prompt, and what the board records of it.
 *
 * A PANE THAT LOST THE RUN'S ENVIRONMENT IS STARTED AGAIN BEFORE IT IS PROMPTED (A11-279). herdr restores a pane's directory and session, not the `--env` the board gave `workspace create`, and a prompt cannot give a running Claude its
 * `ATOMAUT_TICKET`. So a run about to be resumed has its Claude process's environment read ({@link lostEnvironment}); one that lacks a key of {@link runEnvironmentOf} is queued for `reseatRuns` (pool-reseat.ts), which starts it again
 * in the same folder with `--resume` and the resume prompt. A run that is working is only noted, and started again when its agent first sits at a prompt. A read that fails leaves the run alone.
 */
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, runMembers, updateEach } from "../../pool/pool-state.ts";
import type { Entry, Queue, ResumeNote } from "../../queue/queue-entries-and-outcomes.ts";
import { replace } from "../../queue/queue-entries-and-outcomes.ts";
import { SENT_AGAIN, SENT_ONCE } from "../agent-pane.ts";
import { lostEnvironment } from "../lost-environment.ts";
import type { ResumeOrReseatPr, ResumeRunGiven } from "../pool-resume.types.ts";
import { isOwedAfterBoot, recordWake } from "../restart-wake.ts";
import { resumePrompt, utcClock } from "../resume-prompt.ts";
import { isOnItsWait } from "./run-waiting.ts";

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
export const isResumable = (entry: Entry): boolean => entry.phase === "running" && entry.talk !== true;

/**
 * Whether the run of `entry` is still one the board may resume, in the queue as it is now: a pane was read meanwhile without holding the loop, and the run may have ended.
 * @param context The pool context.
 */
export const isStillResumable = (context: PoolContext, entry: Entry): boolean => {
  const held = context.store.get().entries.find((error) => error.ticket.key === entry.ticket.key);
  return held !== undefined && isResumable(held);
};

/**
 * Resume a run at a prompt: send it the resume prompt where it is, or, when its pane lacks the environment the board set at start ({@link lostEnvironment}), queue it for `reseatRuns`, which starts it again with the
 * environment and the prompt. A run restarted is not prompted twice. The environment was read without holding the loop: a run stopped meanwhile is neither prompted nor started again.
 * @param pr the pool, the run, its place and the note the resume records
 */
export async function resumeOrReseat(pr: ResumeOrReseatPr): Promise<void> {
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
export const isRefusedJustNow = (resume: ResumeNote | undefined, now: number): boolean => resume?.refused !== undefined && now - resume.at < RETRY_REFUSED_MS;
