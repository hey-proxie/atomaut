// @ts-check
/**
 * An outcome the board cannot end a run on goes back to the run's live worker once, before the run parks for a person (A11-489, F1 of `docs/human-waits.md`).
 *
 * A WRONG-KIND OR REFUSED OUTCOME IS THE WORKER'S TO FIX. A worker that wrote `published` on a ticket run, `reviewed` outside a review round, `planned` outside a planning run, a `done` that completes nothing, or an `edit`
 * the board does not take, used to park its run Off the escalation list at once: a person was asked to fix what the worker could. The board now tells the live worker what was wrong and which kinds its run can end on, marks
 * the outcome stale so the stop hook asks for a new one, and leaves the run running. The second refused outcome of the same run parks it, with the reason the board always gave.
 *
 * ONCE PER RUN. The count is a file in the run's folder ({@link OUTCOME_SENT_BACK_FILE}), which `clearRunDirectory` removes when a run starts, as it removes the plan send-back's count. It is written before the prompt goes, so a
 * restart in the middle of a send-back never sends it twice. A talk session, whose stop waits in a person's terminal anyway, and a prompt herdr refuses, park as they always did.
 */
import { existsSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { PoolContext } from "../pool/pool-context.types.ts";
import { isPlanning, isSameRun, log, runMembers, runPlace, updateEach } from "../pool/pool-state.ts";
import { sendToAgentAsync } from "../pool-resume/pool-resume.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { isCapPlanner } from "../queue/rounds/queue-cap.ts";
import { isAnsweringFeedback } from "../round-limits/feedback-round-end.ts";
import type { OutcomeKind } from "../ticket-source/outcome/contract-fields.ts";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";
import { markOutcomeStale } from "./pool-outcome.ts";
import type { HeldWork, ParkedUnlessSentBack, RefusedOutcome, SendBack } from "./pool-outcome-send-back.types.ts";

/** The file in a run's folder that says the board has sent a refused outcome back to the run's worker: the refusal's words and when. */
export const OUTCOME_SENT_BACK_FILE = "outcome-sent-back.json";

/** The kinds a planning brief offers, a batch's and a wait cycle's planner round's too. */
const PLANNING_KINDS: readonly OutcomeKind[] = ["planned", "needs-human"];

/** The kinds a review round's brief offers, the round-cap and stand-off planners' too. */
const REVIEW_KINDS: readonly OutcomeKind[] = ["reviewed", "needs-human"];

/** The kinds the brief of a round that answers a review offers: it may also wait on the person's session (HEY-83). */
const ANSWER_KINDS: readonly OutcomeKind[] = ["reviewed", "working", "needs-human"];

/** The kinds a work run's brief offers, after its pull request kind. */
const WORK_KINDS: readonly OutcomeKind[] = ["wrong-repo", "done", "checked", "needs-human", "working"];

/**
 * Send `refused` back to `entry`'s live worker once, before the run parks, for the pool `context`: `refused.park` is called instead when the run gets no send-back (a run that is not running, such as a finished one whose
 * unreadable outcome file was corrected, a talk session, a second refused outcome of the same run) or herdr refuses the prompt. The run is held in `attaching` until herdr has answered, so a pass that reads the same outcome file meanwhile settles nothing twice: it finds the run held before it looks for the
 * send-back's file, which the send-back in flight has written already, so it never parks the run. A run stopped or started again meanwhile is left as the
 * person left it.
 * @param context the pool's context
 * @param entry the run's entry in the queue
 * @param refused the refused outcome, and how the run parks when it gets no send-back
 */
export async function sendBackBeforeParking(context: PoolContext, entry: Entry, refused: ParkedUnlessSentBack): Promise<void> {
  const place = runPlace(context, entry);
  if (!isSameRun(context, entry)) return refused.park(entry);
  if (context.attaching.has(place.name)) return;
  const kinds = outcomeKindsOf(context, entry);
  if (kinds === null || existsSync(join(place.dir, OUTCOME_SENT_BACK_FILE))) return refused.park(entry);
  await whileHeld(context, place.name, () => sendOnce(context, { entry, place, kinds, refused }));
}

/**
 * The outcome kinds `entry`'s brief tells its worker it can end on, as the brief's own `outcomeExamples` list them, or null for a talk session, which gets no send-back. The cap and stand-off planners are review rounds
 * whose brief offers what a review round's does, and a round that answers a review offers `working` too. `context` gives the machine's settings: whether it keeps drafts, and whether it plans. PURE over the entry and the settings.
 * @param context the pool's context, which gives the machine's settings
 * @param entry the run's entry in the queue
 */
export function outcomeKindsOf(context: PoolContext, entry: Entry): readonly OutcomeKind[] | null {
  if (entry.talk === true) return null;
  if (isPlanning(context, entry) || entry.cycleRound !== undefined) return PLANNING_KINDS;
  if (entry.review !== undefined || isCapPlanner(entry)) return isAnsweringFeedback(entry) ? ANSWER_KINDS : REVIEW_KINDS;
  return [context.settings.drafts ? "draft-pr" : "ready-pr", ...WORK_KINDS];
}

/**
 * Run `work` while the run `name` holds its place in the pool's `attaching`. Does nothing when it is held already.
 * @param context the pool's context, which holds `attaching`
 * @param name the run's place name
 * @param work the work to run while the place is held
 */
async function whileHeld(context: PoolContext, name: string, work: HeldWork): Promise<void> {
  if (context.attaching.has(name)) return;
  context.attaching.add(name);
  await releasedAfter(context, name, work);
}

/**
 * Run `work`, then release the run `name` from the pool's `attaching`, whatever `work` did.
 * @param context the pool's context, which holds `attaching`
 * @param name the run's place name
 * @param work the work to run before the place is released
 */
async function releasedAfter(context: PoolContext, name: string, work: HeldWork): Promise<void> {
  try {
    await work();
  } finally {
    context.attaching.delete(name);
  }
}

/**
 * Record the send-back `send`, then prompt the worker of its run over the pool's herdr. The outcome file is read before the prompt goes, so one the worker writes in answer is never taken for the stale one; once herdr
 * took the prompt, that file is marked stale, and the run is not yet seen working on the answer, so an idle pane with no new outcome is not read as a run that stopped. A prompt herdr refuses parks the run.
 * @param context the pool's context, which gives herdr
 * @param send the send-back under way
 */
async function sendOnce(context: PoolContext, send: SendBack): Promise<void> {
  const { entry, place, kinds, refused } = send;
  const stale = writtenAt(place.dir, context.now());
  writeFileSync(join(place.dir, OUTCOME_SENT_BACK_FILE), `${JSON.stringify({ refusal: refused.refusal, at: context.now() })}\n`);
  const unsent = await sendToAgentAsync(context, place, refusedOutcomePrompt(refused, kinds));
  if (!isSameRun(context, entry)) return;
  if (unsent !== null) return parkUnsent(context, send, unsent);
  markOutcomeStale(place.dir, stale);
  updateEach(context, runMembers(context, entry), notSeenWorking);
  log(`${entry.ticket.key}: its outcome was sent back once: ${refused.refusal}`);
}

/** The one line that sends `refused` back to its worker: what the board refused, the `kinds` the run can end on, and, for an `edit`, to drop it. PURE. */
export function refusedOutcomePrompt(refused: RefusedOutcome, kinds: readonly OutcomeKind[]): string {
  const without = refused.edit === true ? " Write it again without \"edit\": propose a change to the ticket's text in your pull request body instead." : "";
  return `The board cannot end this run on the outcome you wrote: ${oneLine(refused.refusal)}. This run can end on: ${kinds.join(", ")}. Decide which fits, write the outcome file again in the shape your brief shows, as the last thing you do.${without}`;
}

/**
 * Park the run of `send` in the pool because herdr would not take its prompt, saying `unsent`, herdr's words, on the board's log.
 * @param context the pool's context
 * @param send the send-back that herdr refused
 * @param unsent herdr's words for the refusal
 */
function parkUnsent(context: PoolContext, send: SendBack, unsent: string): void {
  log(`${send.entry.ticket.key}: its refused outcome could not be sent back (${unsent}), so it waits on a person`);
  send.refused.park(latest(context, send.entry));
}

/** The run `key` in `queue`, not seen working since its worker was told: until it is, its idle pane is no stop. PURE. */
export const notSeenWorking = (queue: Queue, key: string): Queue => replace(queue, key, (entry) => ({ ...entry, seenWorking: false }));

/** When the outcome file in `directory` was written, or `fallback` when it is gone. */
function writtenAt(directory: string, fallback: number): number {
  const path = join(directory, OUTCOME_FILE);
  return existsSync(path) ? statSync(path).mtimeMs : fallback;
}

/** `text` on one line, as herdr's prompt takes it. PURE. */
const oneLine = (text: string): string => text.replaceAll(/\s+/g, " ").trim();

/**
 * The run `entry` as the pool's queue holds it now, or `entry` when it is gone.
 * @param context the pool's context, which holds the queue
 * @param entry the run's entry in the queue
 */
const latest = (context: PoolContext, entry: Entry): Entry => context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key) ?? entry;
