/** The prompt a run's worker is sent once its declared wait ends, the prompt that its background work is gone, and the wake events the log keeps. */
// @ts-check

import { levelLine } from "../../../lib/text/level-line.ts";
import type { OutPath } from "../../board-view/file-holds/file-release.types.ts";
import { ciSinceOf } from "../../ci-spend/view.ts";
import { takeBackFiles } from "../../file-release/take-back.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { isSameRun, log, runMembers, runPlace, updateEach } from "../../pool/pool-state.ts";
import { sendToAgentAsync, SENT_AGAIN, SENT_ONCE } from "../../pool-resume/pool-resume.ts";
import type { Entry, Queue, WorkingNote } from "../../queue/queue-entries-and-outcomes.ts";
import { replace } from "../../queue/queue-entries-and-outcomes.ts";
import { logEvent, shortReason } from "../../queue/run-log.ts";
import { sessionAnswersPath } from "../../session-asks/session-answers.ts";
import { handOver, takeBack } from "../../session-asks/told-answers.ts";
import type { WakingRun } from "../../session-asks/told-answers.types.ts";
import type { Woke } from "../../wait-on/index.types.ts";
import { deadlineOf, MAX_WAKE_TRIES, wakeRefused } from "../../wait-on/wait-note.ts";
import { wakePrompt, wordedAsks } from "../../wait-on/wait-prompt.ts";
import { askCut, WAIT_ITEM_SEPARATOR, waitLabel } from "../../wait-on/wait-types.ts";
import type { SaidWake, SentWake, WakeWorkerInput } from "./run-wake.types.ts";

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
 * @param context the pool
 * @param wake the wake to prompt for, with the run and its note
 * @param wake.entry the run as the queue holds it
 * @param wake.note the run's working note
 * @param wake.woke the wake the note holds
 * @param wake.judged the wait's latest reading, or null
 */
export async function wakeWorker(context: PoolContext, { entry, note, woke, judged }: WakeWorkerInput): Promise<void> {
  const verdict = note.waits === undefined ? null : judged?.verdict ?? null;
  const worded = wordedAsks(verdict);
  const waking = wakingRun(context, entry, worded);
  const handed = handOver(waking);
  const sender = senderOf(note);
  const refusal = "refusal" in handed ? handed.refusal
    : await sender.send(context, runPlace(context, entry), wakePrompt(woke, verdict, { deadline: deadlineOf(note), held: stillOutAfterTakingBack(context, entry), answers: handed.answers.filter(({ ask }) => !worded.includes(ask)) }));
  if (refusal !== null && "answers" in handed) takeBack(waking, handed.answers);
  recordWake(context, entry, { note, woke, refusal });
  sayWake(entry, { woke, refusal, sender });
}

/** The files the run of `entry` gave up that others still hold, once it has taken back the rest through `context` (HEY-595): settled before its wake prompt is worded. */
function stillOutAfterTakingBack(context: PoolContext, entry: Entry): OutPath[] {
  takeBackFiles(context);
  const keys = new Set(runMembers(context, entry).map(({ ticket }) => ticket.key));
  return context.store.get().entries.filter(({ ticket }) => keys.has(ticket.key)).flatMap((member) => member.fileRelease?.out ?? []);
}

/** How the wake of `note` is sent: its last try is not offered again, so its refusal is never info (HEY-426). PURE. */
const senderOf = (note: WorkingNote) => ((note.wakeTries ?? 0) + 1 < MAX_WAKE_TRIES ? SENT_AGAIN : SENT_ONCE);

/** Log that the run of `entry` was prompted for its wait (`woke`), or herdr's `refusal`, at the level its `sender` gives one. */
function sayWake(entry: Entry, { woke, refusal, sender }: SaidWake): void {
  const who = entry.batch ?? entry.ticket.key;
  log(refusal === null ? levelLine(wakeLine(who, woke), "info") : sender.levelled(`${who} could not be prompted for its wait: ${refusal}`, refusal));
}

/**
 * The run of `entry` as its answers are handed over to the worker the pool wakes, whose prompt already words `worded`.
 * @param context the pool
 * @param entry the run as the queue holds it
 * @param worded the asks the prompt words itself
 */
const wakingRun = (context: PoolContext, entry: Entry, worded: readonly string[]): WakingRun => ({
  path: sessionAnswersPath(context.settings.stateDir), keys: runMembers(context, entry).map((member) => member.ticket.key), since: ciSinceOf(entry), now: context.now(), worded, say: log,
});

/** Records the prompt `sent` on each ticket of the run of `entry` that `context` still holds as that run: its `wake` event, and, for a refusal, the try counted on the ticket's note. */
function recordWake(context: PoolContext, entry: Entry, sent: SentWake): void {
  const { woke, refusal } = sent;
  const members = runMembers(context, entry).filter((member) => isSameRun(context, member));
  const at = context.now();
  const event = wakeEvent(sent);
  const marked = (queue: Queue, member: string): Queue =>
    (refusal === null ? queue : replace(queue, member, (held) => (held.working === undefined ? held : { ...held, working: wakeRefused(held.working, refusal, woke) })));
  updateEach(context, members, (queue, member) => logEvent(marked(queue, member), member, { at, body: event }));
}

/** The `wake` event of a sent prompt: its `woke`, what its `note` waited on, and herdr's `refusal` of it. PURE. */
function wakeEvent({ note, woke, refusal }: SentWake) {
  return {
    kind: "wake" as const, why: woke.why, wait: wakeWaitOf(note), ...(woke.on !== undefined && { pending: woke.on }),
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
 * @param context the pool
 * @param entry the run whose worker is told
 */
export async function promptBackgroundGone(context: PoolContext, entry: Entry): Promise<void> {
  const refusal = await sendToAgentAsync(context, runPlace(context, entry), BACKGROUND_GONE_PROMPT);
  if (refusal !== null) log(`${entry.batch ?? entry.ticket.key} could not be told its background work is gone: ${refusal}`);
}
