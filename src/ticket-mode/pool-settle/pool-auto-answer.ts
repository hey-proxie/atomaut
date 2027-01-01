// @ts-check
import { statSync } from "node:fs";
import { join } from "node:path";

import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { answerQuestion } from "../auto-answers/answer-question.ts";
import { askClaude, canAutoAnswer, sourcesFor, UnreadableSourceError } from "../decisions/auto-answer.ts";
import type { Decided } from "../decisions/auto-answer.types.ts";
import { messageOf } from "../decisions/auto-answer/message.ts";
import { answerPrompt } from "../decisions/auto-answer/prompt.ts";
import { percent } from "../decisions/auto-answer/reply.ts";
import type { Unused } from "../guidance/guidance.types.ts";
import { writeAutomaticAnswer } from "../pool/pool-answer.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { herdrRefusal } from "../pool/pool-herdr.ts";
import { isSameRun, log, messageOf as errorOf, runPlace, update } from "../pool/pool-state.ts";
import { promptUnlessAsked } from "../pool-resume/agent-pane.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { AutoAnswer } from "../queue/ticket-reads/auto-answer-record.types.ts";
import { recordAutoAnswer } from "../queue/ticket-reads/queue-answer.ts";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";
import type { Answered, Asked, GivenOutcome, HeldRun, Settled, SourcesRead, TicketsRead, Written } from "./pool-auto-answer.types.ts";
import { answerFromDecisions, canAnswerFromDecisions } from "./pool-decided-answer.ts";
import { markOutcomeStale } from "./pool-outcome.ts";

/**
 * The run as the queue holds it now, or `entry` when it is gone.
 * @param context the pool's context, which holds the queue
 * @param entry the run as it was when the question was asked
 */
const latest = (context: PoolContext, entry: Entry): Entry => context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key) ?? entry;

/**
 * Try to answer `outcome`'s question on `entry`'s run before it is parked for a person: from an accepted project decision, else by the answerer when it is on. `park` ends the run as the board always has: it is called when the answerer gives no answer at the threshold, or when the answer
 * cannot be sent. Does nothing while the same run is already being answered. The run is held, not parked, while the model is asked, so a tick reading the same outcome file asks nothing twice, and nothing is counted or shown as Needs you.
 * A run stopped, retried or started again while the model was asked keeps the person's last word. Its outcome file is marked stale so the stop hook asks for a new one, and the watch does not read the old file again.
 * The answer is recorded with its sources, so the day's tally counts it apart from a person's answers.
 * @param context the pool's context
 * @param entry the run's entry in the queue
 * @param given the run's outcome, which holds the question it asked, and how the run is ended for a person
 * @param given.outcome the run's outcome, which holds the question it asked
 * @param given.park ends the run for a person, as the board always has
 */
export async function answerBeforeParking(context: PoolContext, entry: Entry, given: GivenOutcome): Promise<void> {
  const { outcome, park } = given;
  const place = runPlace(context, entry);
  return didClaimRun(context.attaching, place.name) ? answerClaimedRun({ context, entry, outcome, park, place }) : undefined;
}

/** Holds `name` in `attaching`; false when it was held already. */
function didClaimRun(attaching: Set<string>, name: string): boolean {
  if (attaching.has(name)) return false;
  attaching.add(name);
  return true;
}

async function answerClaimedRun(held: HeldRun): Promise<void> {
  try {
    await answerTheQuestion(held);
  } finally {
    held.context.attaching.delete(held.place.name);
  }
}

async function answerTheQuestion(held: HeldRun): Promise<void> {
  const { context, entry, outcome } = held;
  const question = outcome.reason.trim();
  const decided = await decide(held, question);
  if (!isSameRun(context, entry)) return;
  if (decided === null) return held.park(latest(context, entry));
  if ("unused" in decided) return parkNamingUnused(held, decided.unused);
  if ("parked" in decided) return waitOnPerson(held, `${entry.ticket.key}: not answered automatically, so it waits on a person: ${decided.parked}`);
  return writeSendAndRecord(held, question, decided);
}

/**
 * What the decisions say to the question, else what the answerer does when it is on; null when neither is asked anything. The run `entry` of the pool `context` stopped on `outcome`, which asks `question`.
 */
async function decide({ context, entry, outcome }: HeldRun, question: string): Promise<Settled | null> {
  const found = canAnswerFromDecisions(context, entry, outcome) ? await answerFromDecisions(context, entry, outcome) : null;
  if (found !== null || !canAutoAnswer(context.settings.autoAnswer, entry, outcome)) return found;
  return ask(context, entry, { question, escalation: outcome.escalation });
}

/**
 * Parks the run with the decisions that could not be relied on named on its card. `park` ends the run `entry` of the pool `context`, naming each `unused` decision.
 */
function parkNamingUnused({ context, entry, park }: HeldRun, unused: readonly Unused[]): void {
  log(`${entry.ticket.key}: a project decision matches its question and cannot be relied on, so it waits on a person`);
  park(latest(context, entry), unused);
}

function waitOnPerson({ context, entry, park }: HeldRun, message: string): void {
  log(message);
  park(latest(context, entry));
}

/**
 * Write the answer into the ticket's Decisions, send it to the run, then record it, in that order. A write that fails parks the question and sends nothing. A send that fails parks it too: the entry stays, and
 * the person's later answer outranks it.
 * @param held the run being answered
 * @param question the question the run asked
 * @param decided the answer to write and send
 */
async function writeSendAndRecord(held: HeldRun, question: string, decided: Answered): Promise<void> {
  const { context, entry } = held;
  const written = await writeEntry(held, question, decided);
  if (!isSameRun(context, entry)) return;
  if ("refused" in written) return waitOnPerson(held, `${entry.ticket.key}: its automatic answer could not be written into the ticket (${written.refused}), so it waits on a person`);
  return sendAndRecord(held, { question, ...decided.answered }, written.heading);
}

async function writeEntry({ context, entry }: HeldRun, question: string, decided: Answered): Promise<Written> {
  try {
    return { heading: await writeAutomaticAnswer(context, latest(context, entry), { question, answer: entryTextOf(decided) }) };
  } catch (error) {
    return { refused: errorOf(error).split("\n", 1)[0] };
  }
}

/**
 * What the entry's Answer bullet says: the answer, how it was come by (how sure the model was, unless `how` says otherwise), that no person has seen it and the sources. PURE.
 * @param decided the answer to write
 * @param decided.answered the answer given
 * @param decided.how how it was come by
 */
function entryTextOf({ answered, how = `Answered automatically (${percent(answered.confidence)} sure).` }: Answered): string {
  const cited = answered.sources.map(({ label, url }) => (url === undefined ? label : `${label} (${url})`)).join(", ");
  return `${answered.answer}\n\n${how} No person has seen it. Sources: ${cited}.`;
}

async function sendAndRecord(held: HeldRun, automatic: Omit<AutoAnswer, "at">, heading: string): Promise<void> {
  const { context, entry, place } = held;
  const { now } = context;
  const refusal = await sendAnswer(held, automatic, heading);
  if (refusal !== null) return waitOnPerson(held, `${entry.ticket.key}: its automatic answer could not be sent (${refusal}), so it waits on a person`);
  markOutcomeStale(place.dir, writtenAt(place.dir, now()));
  update(context, (queue) => recordAutoAnswer(queue, entry.ticket.key, { ...automatic, at: now() }));
}

/**
 * The refusal herdr gave when it did not take the answer, or null when it took it.
 * @param held the run being answered
 * @param automatic the question and the answer to send
 * @param heading the heading the ticket records it under
 */
async function sendAnswer(held: HeldRun, automatic: Omit<AutoAnswer, "at">, heading: string): Promise<string | null> {
  try {
    await promptUnlessAsked(held.context, held.place, { text: messageOf(automatic.question, automatic, { heading, url: held.entry.ticket.url }) });
    return null;
  } catch (error) {
    return herdrRefusal(error);
  }
}

/** When the outcome file in `directory` was written, or `fallback` when it is gone. */
function writtenAt(directory: string, fallback: number): number {
  try {
    return statSync(join(directory, OUTCOME_FILE)).mtimeMs;
  } catch {
    return fallback;
  }
}

/**
 * Ask the answerer the run's question, from the sources it reads, and decide at the machine's threshold. A source that cannot be read, or a model that cannot be asked, parks the question, saying why (A11-438:
 * an answer is never made from a part of the sources, nor from the run's older copy of its ticket).
 * @param context the pool's context
 * @param entry the run's entry in the queue
 * @param asked the question the run asked, and the escalation item it names
 * @param asked.question the question
 * @param asked.escalation the item, if any
 */
async function ask(context: PoolContext, entry: Entry, { question, escalation }: Asked): Promise<Decided> {
  const { threshold = 1, model = "haiku" } = context.settings.autoAnswer ?? {};
  const read = await sourcesOf(context, entry);
  if ("parked" in read) return read;
  return answerQuestion({ question, escalation, ...read, prompt: answerPrompt, evidence: null, ask: context.deps.answerer ?? askClaude, threshold, model });
}

/**
 * The sources for `entry`'s run, or the question parked because one of them could not be read. Any other failure is thrown.
 * @param context the pool's context
 * @param entry the run's entry in the queue
 */
export async function sourcesOf(context: PoolContext, entry: Entry): Promise<SourcesRead> {
  const { dir: directory, folder } = runPlace(context, entry);
  try {
    const { run, parent } = await ticketsOf(context, entry);
    return { ticket: run.ticket.description, sources: sourcesFor({ entry: run, parent, ticketDir: directory, folder, others: context.store.get().entries }) };
  } catch (error) {
    if (error instanceof UnreadableSourceError) return { parked: `a source could not be read, so the answer would rest on part of them: ${error.message}` };
    throw error;
  }
}

/**
 * The run with its ticket read fresh (the text the question is asked against, and its parent's key), and that parent when it names one. Throws {@link UnreadableSourceError} when either cannot be read.
 * @param context the pool's context
 * @param entry the run's entry in the queue
 */
async function ticketsOf(context: PoolContext, entry: Entry): Promise<TicketsRead> {
  const fresh = await readFresh(context, entry.ticket.key, "the ticket");
  const run = { ...entry, ticket: { ...entry.ticket, description: fresh.description, ...(fresh.parent && { parent: fresh.parent }) } };
  if (!run.ticket.parent) return { run, parent: null };
  const parent = await readFresh(context, run.ticket.parent, "the parent ticket");
  return { run, parent: { key: parent.key, description: parent.description, url: parent.url } };
}

/**
 * A ticket read fresh from the tracker. Throws {@link UnreadableSourceError} when the tracker has no such ticket or cannot give it: the answerer never answers from the run's older copy.
 * @param context the pool's context
 * @param key the tracker's key of the ticket
 * @param what which ticket it is, for the words that say why it cannot be read
 */
async function readFresh(context: PoolContext, key: string, what: string): Promise<Ticket> {
  const read = await fetchTicket(context, key, what);
  if (read === null) throw new UnreadableSourceError(`the tracker has no ${what} ${key}`);
  return read;
}

async function fetchTicket(context: PoolContext, key: string, what: string): Promise<Ticket | null> {
  try {
    const read = await context.source.read(key);
    return read;
  } catch (error) {
    throw new UnreadableSourceError(`${what} ${key} could not be read fresh (${errorOf(error).split("\n", 1)[0]})`);
  }
}
