// @ts-check
/**
 * module: a reviewer's `needs a decision`, tried before it becomes a Needs-you note (HEY-52). While the model is asked, for at most {@link ANSWER_TIMEOUT_MS}, the note is held back; anything but an answer lets it be
 * written exactly as before. An answer is the reviewer's own Reading 2, written into the ticket's Decisions as an automatic entry, so the board's sweep reviews the head again and counts no round. After one the note
 * for that verdict is held only until a re-review has looked at the head: if the reviewer still asks, a person gets the note.
 */
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { ANSWER_TIMEOUT_MS, askClaude } from "../decisions/auto-answer.ts";
import type { Decided, Source } from "../decisions/auto-answer.types.ts";
import { percent } from "../decisions/auto-answer/reply.ts";
import { recordDecision } from "../decisions/decision-route.ts";
import { decisionVerdictNote } from "../decisions/decision-verdict.ts";
import { decisionsOf } from "../decisions/ticket-decisions.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { underWay } from "../pool/work-under-way.ts";
import { bodyOf } from "../pool-reviewers/review-brief.ts";
import { sourcesOf } from "../pool-settle/pool-auto-answer.ts";
import { isPlanUnreadable, planDecisions } from "../pool-ticket-text/pool-ticket-text.ts";
import { type Entry, find, SETTLED } from "../queue/queue-entries-and-outcomes.ts";
import type { AutoAnswer } from "../queue/ticket-reads/auto-answer-record.types.ts";
import { recordAnswer, recordAutoAnswer } from "../queue/ticket-reads/queue-answer.ts";
import { decisionVerdict } from "../reviewer-port/reviewer-port.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import { answerQuestion } from "./answer-question.ts";
import type { Accepted, Answering, Ask, Askable, Asked, Attempt, Eligible, Found, HeldBack, Memory, NoteFrom, Parking, Reads } from "./ask-before-note.types.ts";
import { AUTOMATIC_WHO, automaticAnswersIn } from "./entry.ts";
import { compared, isAccepting, isTicketDecision, planDecisionIn, reviewQuestion } from "./review-gate.ts";
import type { Verdict } from "./review-gate.types.ts";
import { REVIEWER_VERDICT_LABEL, reviewPrompt } from "./review-prompt.ts";
import { readVerdictForAnswer } from "./verdict.ts";

/** The longest a card is held for an answered verdict while no re-review looks at its head. */
const REREVIEW_HOLD_MS = 60 * 60_000;

/** What the pool remembers of the verdicts it has tried, by `url@head`: a restart forgets them, and the run's note and record stand for them then. */
const MEMORY = new WeakMap<PoolContext, Map<string, Memory>>();

/**
 * The pool's reads of pull requests as the decision note of a run is to be written from them: without the verdict of each one the answerer is being asked about, or has answered and no re-review has looked at yet.
 * Starts asking about a verdict that may be tried.
 *
 * @param context the pool
 * @param entry the run whose note is written
 * @param from where the note would be written from
 * @param from.reads the pull requests as they are judged now
 * @param from.again writes the note again, once the answerer has let go of it
 */
export function askBeforeNote(context: PoolContext, entry: Entry, { reads: judged, again }: NoteFrom): PoolContext["pullReads"] {
  const reads = new Map(judged);
  for (const { url } of openPulls(entry)) {
    withoutHeld(reads, url, (read) => isHeld(context, entry, { url, head: read.head, body: read.decision, again }));
  }
  return reads;
}

/** Takes the verdict out of the read of `url` in `reads` when `isHeldBack` says so. A late one stays: a person has answered it already, so there is nothing to ask a model (HEY-466). */
function withoutHeld(reads: Reads, url: string, isHeldBack: HeldBack): void {
  const read = reads.get(url);
  if (read?.decision === undefined || read.late !== undefined || !isHeldBack({ head: read.head, decision: read.decision })) return;
  reads.set(url, { ...read, decision: undefined });
}

/**
 * Whether the note leaves a verdict out for now.
 *
 * @param context the pool
 * @param entry the run whose note is written
 * @param attempt the verdict, and where it is
 */
function isHeld(context: PoolContext, entry: Entry, attempt: Attempt): boolean {
  const id = `${attempt.url}@${attempt.head}`;
  const memory = memoryOf(context).get(id);
  const answeredAt = answeredAtOf(entry, attempt, memory);
  if (answeredAt !== undefined) return isAwaitingRereview(context, id, answeredAt);
  if (memory?.kind === "asking") return context.now() - memory.at < ANSWER_TIMEOUT_MS;
  return memory === undefined && startAsking(context, entry, attempt);
}

/**
 * Whether the card for a verdict is still held: the switch is on, no re-review has looked since its answer, and the hold has not run out.
 *
 * @param context the pool
 * @param id the verdict's `url@head`
 * @param answeredAt when it was answered
 */
function isAwaitingRereview(context: PoolContext, id: string, answeredAt: number): boolean {
  const isLooked = (context.reviewerMemory.looks.get(id)?.at ?? 0) > answeredAt;
  return context.settings.autoAnswer?.reviews === true && !isLooked && context.now() - answeredAt < REREVIEW_HOLD_MS;
}

/**
 * When the verdict's question was answered, from the pool's memory or the run's record, or undefined when it was not. PURE.
 *
 * @param entry the run, whose record holds its last automatic answer
 * @param attempt the verdict's pull request and head
 * @param memory what the pool remembers of the verdict
 */
function answeredAtOf(entry: Entry, attempt: Attempt, memory: Memory | undefined): number | undefined {
  if (memory?.kind === "answered") return memory.at;
  const record = entry.autoAnswer;
  return record?.pull?.url === attempt.url && record.pull.head === attempt.head ? record.at : undefined;
}

function memoryOf(context: PoolContext): Map<string, Memory> {
  const held = MEMORY.get(context) ?? new Map<string, Memory>();
  MEMORY.set(context, held);
  return held;
}

/**
 * Starts the ask for a verdict that may be tried and says so; false, asking nothing, for one that may not.
 *
 * @param context the pool
 * @param entry the run that holds the pull request
 * @param attempt the verdict, and where it is
 */
function startAsking(context: PoolContext, entry: Entry, attempt: Attempt): boolean {
  const { url, head, body } = attempt;
  if (!isEligibleRun(context, entry, url) || entry.handedBack?.includes(decisionVerdictNote(url, head, body)) === true) return false;
  const parking = { context, entry, id: `${url}@${head}` };
  const verdict = readVerdictForAnswer(body);
  if ("parked" in verdict) return park(parking, verdict.parked);
  memoryOf(context).set(parking.id, { kind: "asking", at: context.now() });
  void underWay(context, `${entry.ticket.key}: the automatic answer to its review`, tryOrPark({ ...parking, ask: { ...attempt, verdict } })).finally(attempt.again);
  return true;
}

/**
 * Whether the run may have a verdict of its pull request tried at all: the switch is on, and it is a finished run of its own with no stand-off, cap round or wait cycle, whose ticket is not settled, and its record holds no automatic answer to anything but this pull request, which a new one would replace. PURE.
 *
 * @param context the pool, whose settings hold the switch
 * @param entry the run
 * @param url the pull request's address
 */
function isEligibleRun(context: PoolContext, entry: Entry, url: string): boolean {
  const isOwn = entry.talk !== true && entry.batch === undefined && (entry.autoAnswer === undefined || entry.autoAnswer.pull?.url === url);
  const isQuiet = entry.phase === "finished" && entry.standoff === undefined && entry.capRound === undefined && entry.cycleRound === undefined;
  return context.settings.autoAnswer?.reviews === true && isOwn && isQuiet && !SETTLED.has(entry.trackerState ?? "");
}

/**
 * Remember that a verdict waits for a person, and say why. Always false: nothing is held back.
 *
 * @param parking the pool, the run and the verdict's `url@head`
 * @param why why it waits
 */
function park(parking: Parking, why: string): false {
  const { context, entry, id } = parking;
  memoryOf(context).set(id, { kind: "parked" });
  log(`${entry.ticket.key}: its reviewer's question on ${id} was not answered automatically, so it waits on a person: ${why}`);
  return false;
}

/** {@link tryVerdict} of `answering`, parking its verdict when the try fails. */
async function tryOrPark(answering: Answering): Promise<void> {
  try {
    await tryVerdict(answering);
  } catch (error) {
    park(answering, messageOf(error));
  }
}

async function tryVerdict(answering: Answering): Promise<void> {
  const eligible = await eligibleToAsk(answering);
  if ("parked" in eligible) return void park(answering, eligible.parked);
  const decided = await askModel(answering, eligible);
  if ("parked" in decided) return void park(answering, decided.parked);
  if (!isAccepting(decided.answered.answer)) return void park(answering, "the answerer did not accept the departure");
  await record(answering, eligible, decided.answered);
}

async function askModel({ context, ask }: Answering, { decision, ticket, sources }: Askable): Promise<Decided> {
  const { threshold = 1, model = "haiku" } = context.settings.autoAnswer ?? {};
  const question = reviewQuestion(decision, ask.verdict.reading2);
  return answerQuestion({ question, ticket: ticket.description, sources, prompt: reviewPrompt, evidence: REVIEWER_VERDICT_LABEL, ask: context.deps.answerer ?? askClaude, threshold, model });
}

/**
 * What the code must find before the model is asked: the verdict is the one posted at this head, it quotes a line of the plan's decisions and no line of the ticket's, and neither this head nor this decision has had
 * an automatic answer. The never list is applied to the question itself, which holds the decision and Reading 2.
 *
 * @param answering the pool, the run and the verdict
 */
async function eligibleToAsk(answering: Answering): Promise<Eligible> {
  const { context, entry, ask } = answering;
  const state = await context.codeHost.readReviewState(ask.url);
  if (state === null || state.head !== ask.head || decisionVerdict(state.reviews, ask.head)?.body !== ask.body) return { parked: "the verdict is not the one posted on the pull request's head" };
  const found = await foundOnTicket(answering);
  if ("parked" in found) return found;
  const read = await sourcesOf(context, entry);
  if ("parked" in read) return read;
  const extra: Source[] = [{ label: REVIEWER_VERDICT_LABEL, url: ask.url, text: ask.body }, { label: "the pull request's description", url: ask.url, text: bodyOf(state) }];
  return { ...found, sources: [...extra.filter(({ text }) => text.trim() !== ""), ...read.sources] };
}

/**
 * The plan decision the verdict quotes and the ticket read fresh, unless the ticket keeps the question for a person.
 *
 * @param answering the pool, the run and the verdict
 */
async function foundOnTicket(answering: Answering): Promise<Found> {
  const { context, entry, ask: { url, head, verdict } } = answering;
  const ticket = await context.source.read(entry.ticket.key);
  if (ticket === null) return { parked: "the tracker has no such ticket" };
  const decision = await planDecisionQuoted(context, entry, verdict);
  if (decision === null) return { parked: "it quotes no line of the plan's decisions" };
  const barred = barredByTicket(ticket, { url, head, decision });
  return barred === null ? { decision, ticket } : { parked: barred };
}

/**
 * The first span the verdict quotes that a line of the plan's decisions holds, or null.
 *
 * @param context the pool, which reads the plan
 * @param entry the run whose plan it is
 * @param verdict the verdict read
 */
async function planDecisionQuoted(context: PoolContext, entry: Entry, verdict: Verdict): Promise<string | null> {
  const plan = await planDecisions(context, entry.ticket.key);
  return plan === null || isPlanUnreadable(plan) ? null : planDecisionIn(plan, verdict);
}

/**
 * Why the ticket as it is now keeps the question for a person, or null. PURE.
 *
 * @param ticket the ticket read fresh
 * @param asked the pull request's address and head, and the plan decision
 */
function barredByTicket(ticket: Ticket, asked: Asked): string | null {
  const { url, head, decision } = asked;
  if (isTicketDecision(ticket.description, decision)) return "it quotes a line of the ticket's own Decisions";
  const answered = automaticAnswersIn(ticket.description);
  if (answered.includes(`${url} at \`${head.slice(0, 8)}\``)) return "this head has had an automatic answer";
  return compared(answered.replaceAll("\n", " ")).includes(compared(decision)) ? "this decision has had an automatic answer" : null;
}

/**
 * Write the answer into the ticket and record it on the run, unless the run, the pull request or the ticket moved while the model was asked, or the answer came too late for the note it held back.
 *
 * @param answering the pool, the run and the verdict
 * @param eligible what the model was asked over
 * @param answered the model's answer
 */
async function record(answering: Answering, eligible: Askable, answered: Accepted): Promise<void> {
  const { context, entry } = answering;
  const fresh = await context.source.read(entry.ticket.key);
  const moved = movedSince(answering, eligible.ticket, fresh);
  if (moved !== null) return void park(answering, moved);
  const refused = await writeEntry(answering, entryText(answering.ask, eligible.decision, answered));
  if (refused !== null) return void park(answering, `the answer could not be written into the ticket (${refused})`);
  recordOnRun(answering, eligible.decision, answered);
}

/** Writes `text` into the Decisions of the run's ticket (`context`, `entry`) and moves the run's copy of the ticket on, or says why not. */
async function writeEntry({ context, entry }: Answering, text: string): Promise<string | null> {
  const landed = (written: Ticket): void => update(context, (queue) => recordAnswer(queue, entry.ticket.key, ticketReadOf(written, context.now())));
  const [status, body] = await recordDecision({ source: context.source, now: context.now, landed }, entry.ticket.key, { text, who: AUTOMATIC_WHO });
  return status === 200 ? null : JSON.stringify(body);
}

function recordOnRun({ context, entry, id, ask }: Answering, decision: string, { confidence, sources }: Accepted): void {
  const at = context.now();
  memoryOf(context).set(id, { kind: "answered", at });
  const automatic: AutoAnswer = { question: `Departure from the plan decision "${decision}"`, answer: ask.verdict.reading2, confidence, sources, at, pull: { url: ask.url, head: ask.head } };
  update(context, (queue) => recordAutoAnswer(queue, entry.ticket.key, automatic));
}

/**
 * Why what the model was asked about no longer stands, or null.
 *
 * @param answering the pool, the run and the verdict
 * @param asked the ticket as it was when the model was asked
 * @param fresh the ticket now
 */
function movedSince(answering: Answering, asked: Ticket, fresh: Ticket | null): string | null {
  const { context, entry, id, ask } = answering;
  const memory = memoryOf(context).get(id);
  if (memory?.kind === "asking" && context.now() - memory.at >= ANSWER_TIMEOUT_MS) return "the answer came too late, after the card was raised";
  const now = find(context.store.get(), entry.ticket.key);
  if (now === undefined || now.finishedAt !== entry.finishedAt || !isEligibleRun(context, now, ask.url)) return "the run moved while the model was asked";
  const read = context.pullReads.get(ask.url);
  if (read?.head !== ask.head || read.decision !== ask.body) return "the pull request moved while the model was asked";
  return fresh !== null && decisionsOf(fresh.description) === decisionsOf(asked.description) ? null : "the ticket's Decisions changed while the model was asked";
}

/**
 * The Decision bullet: the reviewer's Reading 2 word for word, then what it was asked over and that no person has seen it. PURE.
 *
 * @param ask the verdict, and where it is
 * @param decision the plan decision departed from
 * @param answered the model's answer
 */
function entryText(ask: Ask, decision: string, answered: Accepted): string {
  const cited = answered.sources.map(({ label, url }) => (url === undefined ? label : `${label} (${url})`)).join(", ");
  return `${ask.verdict.reading2}\n\nThis accepts the departure of ${ask.url} at \`${ask.head.slice(0, 8)}\` from the plan decision "${decision}". Answered automatically (${percent(answered.confidence)} sure). No person has seen it. Sources: ${cited}.`;
}
