// @ts-check
import { statSync } from "node:fs";
import { join } from "node:path";
import { answerPrompt, askClaude, decide, messageOf, sourcesFor, UnreadableSource } from "../decisions/auto-answer.ts";
import type { Decided } from "../decisions/auto-answer.types.ts";
import { HERDR_CALL_MS, herdrRefusal } from "../pool/pool-herdr.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { markOutcomeStale } from "./pool-outcome.ts";
import { agentTargetAsync } from "../pool-resume/pool-resume.ts";
import { log, messageOf as errorOf, runPlace, isSameRun, update } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { recordAutoAnswer } from "../queue/queue-answer.ts";
import type { Ticket } from "../ticket-source/source.ts";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";
import type { Answered, GivenOutcome, HeldRun, ModelAsk, SourcesRead, TicketsRead } from "./pool-auto-answer.types.ts";

/**
 * The run as the queue holds it now, or `entry` when it is gone.
 * @param context the pool's context, which holds the queue
 * @param entry the run as it was when the question was asked
 */
const latest = (context: PoolContext, entry: Entry): Entry => context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key) ?? entry;

/**
 * Try to answer `outcome`'s question on `entry`'s run before it is parked for a person. `park` ends the run as the board always has: it is called when the answerer gives no answer at the threshold, or when the answer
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
  const decided = await ask(context, entry, question);
  if (!isSameRun(context, entry)) return;
  if ("parked" in decided) return waitOnPerson(held, `${entry.ticket.key}: not answered automatically, so it waits on a person: ${decided.parked}`);
  return sendAndRecord(held, question, decided);
}

function waitOnPerson({ context, entry, park }: HeldRun, message: string): void {
  log(message);
  park(latest(context, entry));
}

async function sendAndRecord(held: HeldRun, question: string, decided: Answered): Promise<void> {
  const { context, entry, place } = held;
  const { now } = context;
  const refusal = await sendAnswer(held, question, decided);
  if (refusal !== null) return waitOnPerson(held, `${entry.ticket.key}: its automatic answer could not be sent (${refusal}), so it waits on a person`);
  markOutcomeStale(place.dir, writtenAt(place.dir, now()));
  update(context, (queue) => recordAutoAnswer(queue, entry.ticket.key, { question, ...decided.answered, at: now() }));
}

/**
 * The refusal herdr gave when it did not take the answer, or null when it took it.
 * @param held the run being answered
 * @param question the question the run asked
 * @param decided the answer to send
 */
async function sendAnswer(held: HeldRun, question: string, decided: Answered): Promise<string | null> {
  const { herdrCall, settings } = held.context;
  try {
    await herdrCall(["--session", settings.herdrSession, "agent", "prompt", await agentTargetAsync(held.context, held.place), messageOf(question, decided.answered)], HERDR_CALL_MS);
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
 * Ask the answerer `question` for `entry`'s run, from the sources it reads, and decide at the machine's threshold. A source that cannot be read, or a model that cannot be asked, parks the question, saying why (A11-438:
 * an answer is never made from a part of the sources, nor from the run's older copy of its ticket).
 * @param context the pool's context
 * @param entry the run's entry in the queue
 * @param question the question the run asked
 */
async function ask(context: PoolContext, entry: Entry, question: string): Promise<Decided> {
  const { threshold = 1, model = "haiku" } = context.settings.autoAnswer ?? {};
  const read = await sourcesOf(context, entry);
  if ("parked" in read) return read;
  return askModel({ context, question, sources: read.sources, threshold, model });
}

async function askModel({ context, question, sources, threshold, model }: ModelAsk): Promise<Decided> {
  try {
    return decide(await (context.deps.answerer ?? askClaude)(answerPrompt(question, sources), model), sources, threshold);
  } catch (error) {
    return { parked: `the answerer could not be asked (${errorOf(error).split("\n", 1)[0]})` };
  }
}

/**
 * The sources for `entry`'s run, or the question parked because one of them could not be read. Any other failure is thrown.
 * @param context the pool's context
 * @param entry the run's entry in the queue
 */
async function sourcesOf(context: PoolContext, entry: Entry): Promise<SourcesRead> {
  const { dir: directory, folder } = runPlace(context, entry);
  try {
    const { run, parent } = await ticketsOf(context, entry);
    return { sources: sourcesFor({ entry: run, parent, ticketDir: directory, folder, others: context.store.get().entries }) };
  } catch (error) {
    if (error instanceof UnreadableSource) return { parked: `a source could not be read, so the answer would rest on part of them: ${error.message}` };
    throw error;
  }
}

/**
 * The run with its ticket read fresh (the text the question is asked against, and its parent's key), and that parent when it names one. Throws {@link UnreadableSource} when either cannot be read.
 * @param context the pool's context
 * @param entry the run's entry in the queue
 */
async function ticketsOf(context: PoolContext, entry: Entry): Promise<TicketsRead> {
  const fresh = await readFresh(context, entry.ticket.key, "the ticket");
  const run = { ...entry, ticket: { ...entry.ticket, description: fresh.description, ...(fresh.parent ? { parent: fresh.parent } : {}) } };
  if (!run.ticket.parent) return { run, parent: null };
  const parent = await readFresh(context, run.ticket.parent, "the parent ticket");
  return { run, parent: { key: parent.key, description: parent.description, url: parent.url } };
}

/**
 * A ticket read fresh from the tracker. Throws {@link UnreadableSource} when the tracker has no such ticket or cannot give it: the answerer never answers from the run's older copy.
 * @param context the pool's context
 * @param key the tracker's key of the ticket
 * @param what which ticket it is, for the words that say why it cannot be read
 */
async function readFresh(context: PoolContext, key: string, what: string): Promise<Ticket> {
  const read = await fetchTicket(context, key, what);
  if (read === null) throw new UnreadableSource(`the tracker has no ${what} ${key}`);
  return read;
}

async function fetchTicket(context: PoolContext, key: string, what: string): Promise<Ticket | null> {
  try {
    const read = await context.source.read(key);
    return read;
  } catch (error) {
    throw new UnreadableSource(`${what} ${key} could not be read fresh (${errorOf(error).split("\n", 1)[0]})`);
  }
}
