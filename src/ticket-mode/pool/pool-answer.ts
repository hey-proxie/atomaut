// @ts-check

import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { AUTOMATIC_WHO } from "../auto-answers/entry.ts";
import { isParked } from "../board-view/waits/crashed-blockers.ts";
import { RELAY_DECISION } from "../brief-text/brief-decisions.ts";
import { UNNAMED, withAnswer } from "../decisions/answer-decision.ts";
import { boardRecordsOf, isSameApartFromRecords } from "../decisions/board-records.ts";
import { DECISIONS_BUSY, holdDecisions, releaseDecisions } from "../decisions/decisions-lock.ts";
import { promptUnlessAsked } from "../pool-resume/agent-pane.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { find } from "../queue/queue-entries-and-outcomes.ts";
import { isPlannersRound, planReadOf } from "../queue/rounds/queue-decisions.ts";
import type { AutoAnswer } from "../queue/ticket-reads/auto-answer-record.types.ts";
import { logAnswered, moveBriefing, movePlannerRead, recordAnswer, recordPersonAfterAuto } from "../queue/ticket-reads/queue-answer.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import type { Answer, Answered, AnsweredEntry, AskedAnswer, AutomaticEntry, SentAnswer, Told, WrittenAnswer } from "./pool-answer.types.ts";
import { isOverruling, requestRefusal, waitingRefusal } from "./pool-answer/answer-refusals.ts";
import type { PoolContext } from "./pool-context.types.ts";
import { herdrRefusal } from "./pool-herdr.ts";
import { proposeFromAnswer } from "./pool-proposal.ts";
import { isPlanning, runPlace, update } from "./pool-state.ts";
export { isBadName } from "../decisions/answer-decision.ts";

/** The answer is in the ticket, and herdr would not take the message to the run: a repeat of the same answer only sends. */
export class AnswerNotDeliveredError extends Error {
  override name = "AnswerNotDeliveredError";
}

/**
 * A person's answer to the run that is waiting on them for `key`. Refused, naming why, unless the run is finished on a `needs-human` the board could read and the ticket is not settled, the request is well formed,
 * and the tracker can write a ticket's text. Then the answer is written into the ticket ({@link writeAnswer}), and then sent to the run ({@link deliver}). Two answers for one ticket are not taken at once.
 * No worker's, planner's or reviewer's text is ever copied into a ticket's Decisions, so a reviewer that honours only what the ticket holds honours only what a person said.
 * Whether the answer overrules an automatic one is decided once, on the run as it was asked, and the ticket is held with the decision route's lock, so neither drops the other's entry.
 * @param context the pool's context: its tracker, store, herdr call and clock
 * @param key the ticket's key, which the run waits on
 * @param given the person's answer, and the name it is headed with when they give one
 */
export async function answer(context: PoolContext, key: string, given: Answer): Promise<Answered> {
  const { answering, source, store } = context;
  const entry = find(store.get(), key);
  const overruling = isOverruling(entry) ? entry.autoAnswer : undefined;
  const refusal = requestRefusal(given) ?? (overruling === undefined ? waitingRefusal(key, entry) : null) ?? (source.updateTicketText === undefined ? `this tracker cannot edit ${key}'s text, so the answer cannot be recorded, and nothing is sent to the run` : null);
  if (refusal !== null || entry === undefined) throw new Error(refusal ?? `${key} is not on the board`);
  if (answering.has(key)) throw new Error(`an answer to ${key} is being written: send yours when it has been`);
  if (!holdDecisions(key)) throw new Error(DECISIONS_BUSY(key));
  answering.add(key);
  return answerWhileAnswering(context, key, { entry, given, overruling });
}

async function answerWhileAnswering(context: PoolContext, key: string, asked: AnsweredEntry): Promise<Answered> {
  const { answering } = context;
  try {
    return await deliverAndPropose(context, asked, await writeHeld(context, asked.entry, asked));
  } finally {
    answering.delete(key);
  }
}

/** Sends the run of `entry`, on the pool `context`, the answer `written` into its ticket, then proposes it as a project decision, whether or not the run took it. */
async function deliverAndPropose(context: PoolContext, { entry }: AnsweredEntry, written: Told): Promise<Answered> {
  try {
    return await deliver(context, entry.ticket.key, written);
  } finally {
    await proposeFromAnswer(context, entry, written);
  }
}

/**
 * Write an automatic answer into the ticket's Decisions under `## Decisions (automatic answer, <date>)` (HEY-52), with the writer a person's answer goes through, so the run's briefing moves with it and no round
 * starts for it. It overrules and closes nothing. Throws, naming why, when the tracker cannot write it or another write holds the Decisions: nothing is written then.
 * @param context the pool's context
 * @param entry the run whose ticket is written
 * @param automatic the question, and the answer as the entry words it
 * @param automatic.question the question the run asked
 * @param automatic.answer what the Answer bullet says
 * @returns the heading the entry stands under
 */
export async function writeAutomaticAnswer(context: PoolContext, entry: Entry, { question, answer }: AutomaticEntry): Promise<string> {
  const { answering, source } = context;
  const key = entry.ticket.key;
  if (source.updateTicketText === undefined) throw new Error(`this tracker cannot edit ${key}'s text`);
  if (answering.has(key) || !holdDecisions(key)) throw new Error(DECISIONS_BUSY(key));
  const written = await writeHeld(context, entry, { given: { answer, who: AUTOMATIC_WHO }, automaticQuestion: question });
  return written.heading;
}

/**
 * Send the run its answer, if a run is waiting for it: one message to the agent of a parked run, which the pool then sees working again and resumes (`watchParked`). A run whose workspace is gone gets nothing, and
 * the answer says so. Throws {@link AnswerNotDeliveredError} when herdr refuses the message.
 * @param context the pool's context
 * @param key the ticket's key
 * @param told the answer the run is told: its question, answer, heading, and whether it overrules an automatic one
 */
async function deliver(context: PoolContext, key: string, told: Told): Promise<Answered> {
  const { now, store } = context;
  const current = find(store.get(), key);
  if (current === undefined || !isWaitingForAnswer(current, told)) {
    return { written: true, delivered: false, why: `${key}'s run has no workspace open or is no longer waiting, so nothing is waiting for the answer: it is in the ticket, and the run that works the ticket next reads it first` };
  }
  await sendAnswer(context, { key, entry: current, told });
  update(context, (queue) => logAnswered(queue, key, now()));
  return { written: true, delivered: true };
}

async function sendAnswer(context: PoolContext, sent: SentAnswer): Promise<void> {
  try {
    await promptUnlessAsked(context, runPlace(context, sent.entry), { text: messageOf(sent.entry, sent.told) });
  } catch (error) {
    throw new AnswerNotDeliveredError(`${sent.key}'s answer is in the ticket, but herdr would not take it to the run (${herdrRefusal(error)}): answer again to send it, and nothing is written twice`);
  }
}

const quoted = (text: string): string => text.trim().split("\n").map((line) => `> ${line}`.trimEnd()).join("\n");

/**
 * The message the run is sent: who answered what, where the ticket records it, and what to do with it. A person who overrules an automatic answer is said to.
 * @param entry the run the message is sent to
 * @param told the answer the run is told
 * @param told.question the question the run asked
 * @param told.answer the answer as the person gave it
 * @param told.heading the heading the entry stands under in the ticket
 * @param told.overruled whether the person overrules an automatic answer
 */
function messageOf(entry: Entry, { question, answer, heading, overruled }: Told): string {
  const opening = overruled
    ? "A person overruled the automatic answer to your question. Their answer replaces it: undo what you did only because of the automatic answer, and drop it from \"Decisions made without a person\"."
    : "A person answered your question through the board.";
  return `${opening}\n\nYour question:\n\n${quoted(question)}\n\nTheir answer:\n\n${quoted(answer)}\n\n`
    + `The board recorded both in the ticket's Decisions, under the heading \`${heading}\`, at ${entry.ticket.url}. Carry on with that answer: it overrides the plan and your own preference where they differ. `
    + `${RELAY_DECISION} Write the outcome file again as the last thing you do.`;
}

/**
 * Whether `entry`'s agent is there to be told: a run parked on its question, or, for a person who overrules an automatic answer, a run that is still running or parked with its workspace open. PURE.
 * @param entry the run
 * @param told the answer the run is told
 * @param told.overruled whether the person overrules an automatic answer
 */
function isWaitingForAnswer(entry: Entry, { overruled }: Told): boolean {
  if (overruled) return entry.workspace !== undefined && (entry.phase === "running" || isParked(entry));
  return isParked(entry) && entry.outcome?.kind === "needs-human";
}

/**
 * {@link writeAnswer} for a ticket {@link holdDecisions} holds, released once the write is done or refused, so the delivery after it holds no decision back.
 * @param context the pool's context
 * @param entry the run whose ticket is written
 * @param asked the person's answer, and the automatic answer it overrules when there is one
 */
async function writeHeld(context: PoolContext, entry: Entry, asked: AskedAnswer): Promise<Told> {
  try {
    return await writeAnswer(context, entry, asked);
  } finally {
    releaseDecisions(entry.ticket.key);
  }
}

/**
 * Write the answer into the ticket's description, read fresh, under the question of the automatic answer it is `overruling`, when there is one (A11-438), unless it is there already, and move the run's copy of the ticket on. Throws, naming why, when the tracker has no such ticket or refuses the write: nothing
 * has been sent to the run then.
 * The answer is recorded with the write, delivered or not, so it is the person's from now on, and it overrules or closes an automatic answer the run still holds.
 * @param context the pool's context
 * @param entry the run whose ticket is written
 * @param asked the person's answer and the name it is headed with, and the automatic answer it overrules, when there is one
 */
async function writeAnswer(context: PoolContext, entry: Entry, asked: AskedAnswer): Promise<Told> {
  const { now, source } = context;
  const key = entry.ticket.key;
  const question = asked.automaticQuestion ?? questionOf(entry, asked.overruling);
  const fresh = await source.read(key);
  if (fresh === null) throw new Error(`the tracker has no ticket ${key}`);
  const at = now();
  const entered = withAnswer(fresh.description, { question, answer: asked.given.answer.trim(), who: await nameOf(source, asked.given.who), date: dateOf(at) });
  if (entered.added) await writeDecisions(source, key, entered.description);
  recordWrittenAnswer(context, { entry, fresh, description: entered.description, at, after: afterOf(asked) });
  return { question, answer: asked.given.answer, heading: entered.heading, overruled: asked.overruling !== undefined };
}

/**
 * What a written answer does to an automatic answer the run holds: a person's overrules or closes it, and the board's own does neither. PURE.
 * @param asked the answer being written
 * @param asked.automaticQuestion the question of the board's own answer, when it is one
 * @param asked.overruling the automatic answer a person's overrules, when there is one
 */
function afterOf({ automaticQuestion, overruling }: AskedAnswer): "overruled" | "closed" | undefined {
  if (automaticQuestion !== undefined) return undefined;
  return overruling === undefined ? "closed" : "overruled";
}

async function writeDecisions(source: TicketSource, key: string, description: string): Promise<void> {
  try {
    await source.updateTicketText?.(key, { description });
  } catch (error) {
    throw new Error(`${key}'s Decisions could not be written (${String((error as Error)?.message ?? error).split("\n", 1)[0]}): nothing was sent to the run`, { cause: error });
  }
}

function recordWrittenAnswer(context: PoolContext, written: WrittenAnswer): void {
  const { entry, fresh, description, at, after } = written;
  const key = entry.ticket.key;
  const isLatest = !isToldNobody(context, entry) && hasReadLatest(context, entry, fresh);
  const move = isPlannersRound(entry) ? movePlannerRead : moveBriefing;
  const read = ticketReadOf({ description, updatedAt: fresh.updatedAt }, at);
  const recorded = (queue: Queue): Queue => {
    const answered = recordAnswer(queue, key, read);
    return after === undefined ? answered : recordPersonAfterAuto(answered, key, { now: at, how: after });
  };
  update(context, (queue) => (isLatest ? move(recorded(queue), key, read) : recorded(queue)));
}

/**
 * Whether an answer reaches no agent of the run `entry` of the pool `context`: a finished planning run with no workspace. What it was briefed with does not move then, so that a retry of its held plan sees the answer
 * as new (HEY-589).
 */
const isToldNobody = (context: PoolContext, entry: Entry): boolean => entry.phase === "finished" && entry.workspace === undefined && isPlanning(context, entry);

/**
 * Whether the run was briefed with the ticket's text as `fresh` holds it, the board's records aside.
 * @param context the pool's context, whose queue holds the records
 * @param entry the run
 * @param fresh the ticket as the tracker holds it
 */
function hasReadLatest(context: PoolContext, entry: Entry, fresh: Ticket): boolean {
  const planRead = planReadOf(entry);
  return planRead !== undefined && isSameApartFromRecords(planRead.description, fresh.description, boardRecordsOf(context.store.get(), entry.ticket.key));
}

/**
 * The name the entry is headed with: the one given, else the tracker's name for the key's person, else "a person".
 * @param source the tracker the name is asked of
 * @param who the name the person gave, if any
 */
export async function nameOf(source: TicketSource, who: string | undefined): Promise<string> {
  if (who !== undefined) return who.trim();
  return viewerNameOf(source);
}

async function viewerNameOf(source: TicketSource): Promise<string> {
  try {
    const name = await source.viewer?.();
    return name?.trim() || UNNAMED;
  } catch {
    return UNNAMED;
  }
}

/**
 * The question a person's answer to `entry` answers: the one the automatic answer it overrules answered, when there is one, else the run's own `needs-human` reason, which nothing an agent writes later can change. PURE.
 * @param entry the run
 * @param overruling the automatic answer the answer overrules, when there is one
 */
function questionOf(entry: Entry, overruling: AutoAnswer | undefined): string {
  if (overruling !== undefined) return overruling.question;
  return entry.outcome?.kind === "needs-human" ? entry.outcome.reason.trim() : "";
}

/**
 * The board's local date, `YYYY-MM-DD`.
 * @param at the time, in milliseconds
 */
export function dateOf(at: number): string {
  const day = new Date(at);
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part, at) => String(part).padStart(at === 0 ? 4 : 2, "0")).join("-");
}
