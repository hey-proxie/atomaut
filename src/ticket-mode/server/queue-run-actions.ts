/**
 * The actions on one queued run: the verbs that answer at once, a person's override of the overlap wait, and the answer a person gives the run waiting on them.
 */
import type { Json } from "../board-routes/local-http.types.ts";
import { decisionWritingRoute, isDecisionWrite } from "../decisions/decision-writing-route.ts";
import type { Retried } from "../held-plans/held-plans.types.ts";
import { paneInputRoute } from "../pane-screen/pane-input-route.ts";
import { AnswerNotDeliveredError } from "../pool/pool.ts";
import { amend } from "../queue/queue-entries-and-outcomes.ts";
import { approve, startAnyway } from "../queue/queue-transitions.ts";
import { markByOperator } from "../queue/run-log.ts";
import { queueView } from "../queue-view/queue-view.ts";
import { recordRemoval, UNNAMED_REMOVER } from "../removals/removals.ts";
import type { Board } from "./board-types.types.ts";
import type { AnswerGiven, OverrideGiven, QueueActionGiven, QueueMutation, QueueMutationGiven, RemoveGiven, Reply, RunAct } from "./queue-run-actions.types.ts";
import { validChange } from "./saved-choice.ts";

/** What each verb of a queued run does, by the verb in the path. A verb that is not here does nothing. */
const QUEUE_MUTATIONS: ReadonlyMap<string, QueueMutation> = new Map<string, QueueMutation>([
  ["approve", ({ board: { store, now }, key }) => { store.set(approve(store.get(), key, now())); }],
  ["respond", async ({ board: { pool }, key }) => { await pool.respond(key); }],
  ["talk", ({ board: { pool }, key }) => { pool.talk?.(key); }],
  ["start-anyway", (given) => overrideOverlap(given)],
  ["stop", ({ board: { pool }, key }) => { pool.stop(key); }],
  ["close", async ({ board: { pool }, key }) => { await pool.close(key); }],
  ["dismiss", async ({ board: { pool }, key, body }) => { await pool.dismiss(key, { refuseOpenPull: body.refuseOpenPull === true }); }],
  ["apply-edit", async ({ board: { pool }, key }) => { await pool.applyEdit(key); }],
  ["discard-edit", ({ board: { pool }, key }) => { pool.discardEdit(key); }],
]);

/** What one queued run's action does before the board's answer, as `given`; what the operator run asked is marked as its own in the run's log (HEY-636). */
export async function queueActionOf(given: QueueActionGiven): Promise<[number, unknown] | undefined> {
  const { board: { store, now }, key, body } = given;
  const since = now();
  const answer = await actionOf(given);
  if (body.by === "operator") store.set(markByOperator(store.get(), key, since));
  return answer;
}

/**
 * What {@link queueActionOf} does, whoever asks: the verbs that answer at once, the remove's refusal, and the retry's. Undefined when the run's own change is the one
 * left to make, and the route answers the queue's view. A person's decision appended to the ticket's Decisions with no run waiting on one (A11-467): the tracker is written, and the queue is not.
 * The pool's, like Dismiss: a queued run's ticket is put back before the run leaves the queue, and a run that is not queued is a 409 that says why, not a 200 over an unchanged run (HEY-107).
 * The pool's, like Respond: a parked run's workspace is closed first, a `wrong-repo` naming the organisation's repository is queued there, and a run that cannot be retried is a 409 that says why, not a 200 (A11-355).
 *
 * @param parts what the action acts on
 * @param parts.board the board the run is on
 * @param parts.verb the run's action, from the path
 * @param parts.key the run's key
 * @param parts.body the request's body
 */
async function actionOf({ board, verb, key, body }: QueueActionGiven): Promise<[number, unknown] | undefined> {
  const { store, pool } = board;
  if (verb === "answer") return answerRoute(board, key, body);
  if (verb === "input") return paneInputRoute(pool.typeIntoPane, key, body);
  if (isDecisionWrite(verb, body)) return decisionWritingRoute({ ...board, start: () => overrideOverlap({ board, key }), view: () => queueView(board), tellDecision: pool.tellDecision }, { verb, key, body });
  if (verb === "amend") store.set(amend(store.get(), key, validChange(body, ["model", "effort"])));
  const refused = verb === "remove" ? await removeRun({ board, key, body }) : (verb === "retry" ? await retryRoute(board, key) : undefined);
  if (refused !== undefined) return refused;
  await queueMutationOf({ board, verb, key, body });
  return undefined;
}

/**
 * A person's Remove, recorded once the run has left the board (HEY-574): the operator run does not offer the ticket again until a person queues it. A Remove that leaves a run under the key, as of a queued talk session, or that
 * found none, records nothing. A `who` that is not text is refused before anything is removed.
 *
 * @param given what the Remove acts on
 * @param given.board the board the run is on
 * @param given.key the run's key
 * @param given.body the request's body, with an optional `who`
 */
async function removeRun({ board, key, body }: RemoveGiven): Promise<[number, unknown] | undefined> {
  const { store, pool, now } = board;
  const who = whoOf(body, "removal")?.trim() || UNNAMED_REMOVER;
  const isOnBoard = () => store.get().entries.some(({ ticket }) => ticket.key === key);
  const wasOnBoard = isOnBoard();
  const refused = await refusalOf(() => pool.remove(key));
  if (wasOnBoard && !isOnBoard()) store.set(recordRemoval(store.get(), key, { at: now(), who }));
  return refused;
}

/** The `who` of a request's body, when it names one. THROWS for one that is not text, naming what would be `recorded` under it. PURE. */
function whoOf({ who }: Json, recorded: "answer" | "removal"): string | undefined {
  if (who !== undefined && typeof who !== "string") throw new Error(`who must be the name the ${recorded} is recorded under`);
  return who;
}

/** A person's Retry of the run `key` on `board`: the 409 that says why, the queue with `retried` when a held plan was attached or is to be amended (HEY-589), or undefined for the plain answer. */
async function retryRoute(board: Board, key: string): Promise<[number, unknown] | undefined> {
  const retry = board.pool.retry;
  if (retry === undefined) throw new Error("this board takes no retry");
  let retried: Retried | undefined;
  const refused = await refusalOf(async () => { retried = await retry.call(board.pool, key); });
  if (refused !== undefined || retried === undefined) return refused;
  board.wake();
  return [200, { ...queueView(board), retried }];
}

/** Run `act`: the 409 that says why when it refuses, or undefined when it did what was asked. */
async function refusalOf(act: RunAct): Promise<[number, unknown] | undefined> {
  try {
    await act();
    return undefined;
  } catch (error) {
    return [409, { error: String((error as Error)?.message ?? error) }];
  }
}

/**
 * The queued run's change that leaves the answer to the queue's view: approve, respond, talk, start anyway, stop, close, dismiss, and the edit's apply or discard. The pool's, like Close:
 * a parked run's workspace is closed before its round is queued, and a refusal is named (A11-154). A talk session needs a saved session to resume, and says so when there is none. A person's
 * override of the overlap wait is recorded on the run and logged (A11-125). The pool's, like Close: a parked run's workspace is closed before the run leaves the board. Apply re-reads the
 * ticket before it writes, and Discard drops the proposal the queue holds (A11-91). Only a person's request does either. Dismiss refuses an open pull request only when the request asks it to with `refuseOpenPull: true` (HEY-627).
 *
 * @param parts what the change acts on
 * @param parts.board the board the run is on
 * @param parts.verb the run's action, from the path
 * @param parts.key the run's key
 * @param parts.body the request's body
 */
async function queueMutationOf({ board, verb, key, body }: QueueMutationGiven): Promise<void> {
  await QUEUE_MUTATIONS.get(verb)?.({ board, key, body });
}

/**
 * A person's override of the overlap wait, which the board records on the run and logs (A11-125).
 *
 * @param parts what the override acts on
 * @param parts.board the board the run is on
 * @param parts.key the run's key
 */
async function overrideOverlap({ board, key }: OverrideGiven): Promise<void> {
  const { store, now } = board;
  store.set(startAnyway(store.get(), key, now()));
  process.stderr.write(`ticket:serve: ${key} starts anyway: a person overrode its overlap with ${store.get().entries.find((entry) => entry.ticket.key === key)?.overlapOverride?.holder ?? "a run"}\n`);
}

/**
 * A person's answer to the run waiting on them (A11-250): `{ answer, who? }`. The pool writes it into the ticket's Decisions and then sends it to the run. The answer is the queue and what the pool did: `written`, `delivered`
 * and, when the run was not told, `why`. A refusal is a 400 with its reason; an answer in the ticket that herdr would not take to the run is a 502, which says so.
 *
 * @param board the board the run is on
 * @param key the run's key
 * @param body the request's body, with the `answer` and an optional `who`
 */
async function answerRoute(board: Board, key: string, body: Json): Promise<[number, unknown]> {
  if (board.pool.answer === undefined) throw new Error("this board takes no answers");
  const reply = replyOf(body);
  return answeredOrNotDelivered({ board, answer: board.pool.answer, key, reply });
}

function replyOf(body: Json): Reply {
  if (typeof body.answer !== "string") throw new TypeError("answer must be the text of the person's answer");
  const who = whoOf(body, "answer");
  return { answer: body.answer, ...(who !== undefined && { who }) };
}

async function answeredOrNotDelivered({ board, answer, key, reply }: AnswerGiven): Promise<[number, unknown]> {
  try {
    const answered = await answerRun({ board, answer, key, reply });
    return [200, { ...queueView(board), ...answered }];
  } catch (error) {
    if (!(error instanceof AnswerNotDeliveredError)) throw error;
    return notDelivered(board, error);
  }
}

function notDelivered(board: Board, error: AnswerNotDeliveredError): [number, unknown] {
  board.wake();
  return [502, { error: error.message, written: true, delivered: false }];
}

async function answerRun({ board, answer, key, reply }: AnswerGiven) {
  const answered = await answer.call(board.pool, key, reply);
  board.wake();
  return answered;
}
