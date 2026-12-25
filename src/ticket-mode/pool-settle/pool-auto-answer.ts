// @ts-check
import { statSync } from "node:fs";
import { join } from "node:path";
import { answerPrompt, askClaude, decide, messageOf, sourcesFor, UnreadableSource } from "../decisions/auto-answer.ts";
import type { Decided, Source } from "../decisions/auto-answer.types.ts";
import { HERDR_CALL_MS, herdrRefusal } from "../pool/pool-herdr.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { markOutcomeStale } from "./pool-outcome.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { agentTargetAsync } from "../pool-resume/pool-resume.ts";
import { log, messageOf as errorOf, runPlace, isSameRun, update } from "../pool/pool-state.ts";
import { type Entry, type Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { recordAutoAnswer } from "../queue/queue-answer.ts";
import type { Ticket } from "../ticket-source/source.ts";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";

type HeldRun = Readonly<{ ctx: PoolContext; entry: Entry; outcome: Extract<Outcome, { kind: "needs-human" }>; park: (entry: Entry) => void; place: RunPlace }>;

type Answered = Extract<Decided, { answered: unknown }>;

type ModelAsk = Readonly<{ ctx: PoolContext; question: string; sources: readonly Source[]; threshold: number; model: string }>;

/**
 * The run as the queue holds it now, or `entry` when it is gone.
 * @param ctx the pool's context, which holds the queue
 * @param entry the run as it was when the question was asked
 */
const latest = (ctx: PoolContext, entry: Entry): Entry => ctx.store.get().entries.find((each) => each.ticket.key === entry.ticket.key) ?? entry;

/**
 * Try to answer `outcome`'s question on `entry`'s run before it is parked for a person. `park` ends the run as the board always has: it is called when the answerer gives no answer at the threshold, or when the answer
 * cannot be sent. Does nothing while the same run is already being answered. The run is held, not parked, while the model is asked, so a tick reading the same outcome file asks nothing twice, and nothing is counted or shown as Needs you.
 * A run stopped, retried or started again while the model was asked keeps the person's last word. Its outcome file is marked stale so the stop hook asks for a new one, and the watch does not read the old file again.
 * The answer is recorded with its sources, so the day's tally counts it apart from a person's answers.
 * @param ctx the pool's context
 * @param entry the run's entry in the queue
 * @param given the run's outcome, which holds the question it asked, and how the run is ended for a person
 * @param given.outcome the run's outcome, which holds the question it asked
 * @param given.park ends the run for a person, as the board always has
 */
export async function answerBeforeParking(ctx: PoolContext, entry: Entry, given: { outcome: Extract<Outcome, { kind: "needs-human" }>; park: (entry: Entry) => void }): Promise<void> {
  const { outcome, park } = given;
  const place = runPlace(ctx, entry);
  return claimRun(ctx.attaching, place.name) ? answerClaimedRun({ ctx, entry, outcome, park, place }) : undefined;
}

/** Holds `name` in `attaching`; false when it was held already. */
function claimRun(attaching: Set<string>, name: string): boolean {
  if (attaching.has(name)) return false;
  attaching.add(name);
  return true;
}

async function answerClaimedRun(held: HeldRun): Promise<void> {
  try {
    await answerTheQuestion(held);
  } finally {
    held.ctx.attaching.delete(held.place.name);
  }
}

async function answerTheQuestion(held: HeldRun): Promise<void> {
  const { ctx, entry, outcome } = held;
  const question = outcome.reason.trim();
  const decided = await ask(ctx, entry, question);
  if (!isSameRun(ctx, entry)) return;
  if ("parked" in decided) return waitOnPerson(held, `${entry.ticket.key}: not answered automatically, so it waits on a person: ${decided.parked}`);
  return sendAndRecord(held, question, decided);
}

function waitOnPerson({ ctx, entry, park }: HeldRun, message: string): void {
  log(message);
  park(latest(ctx, entry));
}

async function sendAndRecord(held: HeldRun, question: string, decided: Answered): Promise<void> {
  const { ctx, entry, place } = held;
  const { now } = ctx;
  const refusal = await sendAnswer(held, question, decided);
  if (refusal !== null) return waitOnPerson(held, `${entry.ticket.key}: its automatic answer could not be sent (${refusal}), so it waits on a person`);
  markOutcomeStale(place.dir, writtenAt(place.dir, now()));
  update(ctx, (queue) => recordAutoAnswer(queue, entry.ticket.key, { question, ...decided.answered, at: now() }));
}

/**
 * The refusal herdr gave when it did not take the answer, or null when it took it.
 * @param held the run being answered
 * @param question the question the run asked
 * @param decided the answer to send
 */
async function sendAnswer(held: HeldRun, question: string, decided: Answered): Promise<string | null> {
  const { herdrCall, settings } = held.ctx;
  try {
    await herdrCall(["--session", settings.herdrSession, "agent", "prompt", await agentTargetAsync(held.ctx, held.place), messageOf(question, decided.answered)], HERDR_CALL_MS);
    return null;
  } catch (err) {
    return herdrRefusal(err);
  }
}

/** When the outcome file in `dir` was written, or `fallback` when it is gone. */
function writtenAt(dir: string, fallback: number): number {
  try {
    return statSync(join(dir, OUTCOME_FILE)).mtimeMs;
  } catch {
    return fallback;
  }
}

/**
 * Ask the answerer `question` for `entry`'s run, from the sources it reads, and decide at the machine's threshold. A source that cannot be read, or a model that cannot be asked, parks the question, saying why (A11-438:
 * an answer is never made from a part of the sources, nor from the run's older copy of its ticket).
 * @param ctx the pool's context
 * @param entry the run's entry in the queue
 * @param question the question the run asked
 */
async function ask(ctx: PoolContext, entry: Entry, question: string): Promise<Decided> {
  const { threshold = 1, model = "haiku" } = ctx.settings.autoAnswer ?? {};
  const read = await sourcesOf(ctx, entry);
  if ("parked" in read) return read;
  return askModel({ ctx, question, sources: read.sources, threshold, model });
}

async function askModel({ ctx, question, sources, threshold, model }: ModelAsk): Promise<Decided> {
  try {
    return decide(await (ctx.deps.answerer ?? askClaude)(answerPrompt(question, sources), model), sources, threshold);
  } catch (err) {
    return { parked: `the answerer could not be asked (${errorOf(err).split("\n")[0]})` };
  }
}

/**
 * The sources for `entry`'s run, or the question parked because one of them could not be read. Any other failure is thrown.
 * @param ctx the pool's context
 * @param entry the run's entry in the queue
 */
async function sourcesOf(ctx: PoolContext, entry: Entry): Promise<Readonly<{ sources: readonly Source[] }> | Extract<Decided, { parked: string }>> {
  const { dir, folder } = runPlace(ctx, entry);
  try {
    const { run, parent } = await ticketsOf(ctx, entry);
    return { sources: sourcesFor({ entry: run, parent, ticketDir: dir, folder, others: ctx.store.get().entries }) };
  } catch (err) {
    if (err instanceof UnreadableSource) return { parked: `a source could not be read, so the answer would rest on part of them: ${err.message}` };
    throw err;
  }
}

/**
 * The run with its ticket read fresh (the text the question is asked against, and its parent's key), and that parent when it names one. Throws {@link UnreadableSource} when either cannot be read.
 * @param ctx the pool's context
 * @param entry the run's entry in the queue
 */
async function ticketsOf(ctx: PoolContext, entry: Entry): Promise<Readonly<{ run: Entry; parent: Readonly<{ key: string; description: string; url: string }> | null }>> {
  const fresh = await readFresh(ctx, entry.ticket.key, "the ticket");
  const run = { ...entry, ticket: { ...entry.ticket, description: fresh.description, ...(fresh.parent ? { parent: fresh.parent } : {}) } };
  if (!run.ticket.parent) return { run, parent: null };
  const parent = await readFresh(ctx, run.ticket.parent, "the parent ticket");
  return { run, parent: { key: parent.key, description: parent.description, url: parent.url } };
}

/**
 * A ticket read fresh from the tracker. Throws {@link UnreadableSource} when the tracker has no such ticket or cannot give it: the answerer never answers from the run's older copy.
 * @param ctx the pool's context
 * @param key the tracker's key of the ticket
 * @param what which ticket it is, for the words that say why it cannot be read
 */
async function readFresh(ctx: PoolContext, key: string, what: string): Promise<Ticket> {
  const read = await fetchTicket(ctx, key, what);
  if (read === null) throw new UnreadableSource(`the tracker has no ${what} ${key}`);
  return read;
}

async function fetchTicket(ctx: PoolContext, key: string, what: string): Promise<Ticket | null> {
  try {
    const read = await ctx.source.read(key);
    return read;
  } catch (err) {
    throw new UnreadableSource(`${what} ${key} could not be read fresh (${errorOf(err).split("\n")[0]})`);
  }
}
