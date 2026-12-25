/** The prompt a run's worker is sent once its declared wait ends, the prompt that its background work is gone, and the wake events the log keeps. */
// @ts-check

import { log, runMembers, runPlace, sameRun, updateEach } from "../pool/pool-state.ts";
import { levelLine } from "../../lib/level-line.ts";
import { type Entry, type Queue, replace, type WorkingNote } from "../queue/queue-entries-and-outcomes.ts";
import { deadlineOf, wakeRefused } from "../wait-on/wait-note.ts";
import { wakePrompt, wordedAsks } from "../wait-on/wait-prompt.ts";
import { sessionAnswersPath } from "../session-asks/session-answers.ts";
import { handOver, takeBack, type WakingRun } from "../session-asks/told-answers.ts";
import { ciSinceOf } from "../ci-spend/view.ts";
import { sendToAgentAsync } from "../pool-resume/pool-resume.ts";
import { type Judged } from "../wait-on/wait-verdict.ts";
import { askCut, WAIT_ITEM_SEPARATOR, waitLabel, type Woke } from "../wait-on/wait-types.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { logEvent, shortReason } from "../queue/run-log.ts";

/** What the board tells a worker whose run is idle with no background work to wake it, once (A11-85). */
const BACKGROUND_GONE_PROMPT = "your background work is gone; check it and carry on";

/** The log line of a worker the board prompted for its wait, once (A11-245). PURE.
 * @param who the run's name in the log
 * @param woke why the worker was woken
 */
const wakeLine = (who: string, woke: Woke): string =>
  `${who} was prompted once ${woke.why === "late" ? "because its wait passed its deadline" : `because what it waited on ${woke.why === "failed" ? "failed" : "finished"}`}`;

/**
 * Prompt a run's worker, once, for the wait the note's `woke` says ended or passed its deadline (A11-245). `woke` was written to the note before this is called, so a restart or a repeated tick never sends it twice. A prompt herdr
 * refuses is counted and the wake is offered again on the next pass, up to {@link MAX_WAKE_TRIES}, after which the run is marked stalled with the refusal. Each prompt, taken or refused, is a `wake` event in the log of every ticket of the run (HEY-43):
 * the note that says `woke` goes with the run, and the log is kept when its card is dismissed. A run a person stopped while herdr answered has ended, and logs none: its end stays the newest event, which its Timeline words.
 * Every answer of the person's session the worker has not been told goes with the prompt (HEY-405), marked told before it is sent and untold again when herdr refuses it.
 * @param ctx the pool
 * @param wake the wake to prompt for, with the run and its note
 * @param wake.entry the run as the queue holds it
 * @param wake.note the run's working note
 * @param wake.woke the wake the note holds
 * @param wake.judged the wait's latest reading, or null
 */
export async function wakeWorker(ctx: PoolContext, { entry, note, woke, judged }: { entry: Entry; note: WorkingNote; woke: Woke; judged: Judged | null }): Promise<void> {
  const who = entry.batch ?? entry.ticket.key;
  const verdict = note.waits === undefined ? null : judged?.verdict ?? null;
  const worded = wordedAsks(verdict);
  const waking = wakingRun(ctx, entry, worded);
  const handed = handOver(waking);
  const refusal = "refusal" in handed ? handed.refusal
    : await sendToAgentAsync(ctx, runPlace(ctx, entry), wakePrompt(woke, verdict, { deadline: deadlineOf(note), answers: handed.answers.filter(({ ask }) => !worded.includes(ask)) }));
  if (refusal !== null && "answers" in handed) takeBack(waking, handed.answers);
  recordWake(ctx, entry, { note, woke, refusal });
  log(refusal === null ? levelLine(wakeLine(who, woke), "info") : `${who} could not be prompted for its wait: ${refusal}`);
}

/** The run of `entry` as its answers are handed over to the worker `ctx` wakes, whose prompt already words `worded`. */
const wakingRun = (ctx: PoolContext, entry: Entry, worded: readonly string[]): WakingRun => ({
  path: sessionAnswersPath(ctx.settings.stateDir), keys: runMembers(ctx, entry).map((member) => member.ticket.key), since: ciSinceOf(entry), now: ctx.now(), worded, say: log,
});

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
  updateEach(ctx, members, (queue, member) => logEvent(marked(queue, member), member, { at, body: event }));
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

/** Tell a run's worker, once, that its background work is gone: it checks it and carries on. A refusal is said, and nothing else is sent.
 * @param ctx the pool
 * @param entry the run whose worker is told
 */
export async function promptBackgroundGone(ctx: PoolContext, entry: Entry): Promise<void> {
  const refusal = await sendToAgentAsync(ctx, runPlace(ctx, entry), BACKGROUND_GONE_PROMPT);
  if (refusal !== null) log(`${entry.batch ?? entry.ticket.key} could not be told its background work is gone: ${refusal}`);
}
