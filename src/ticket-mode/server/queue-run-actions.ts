/**
 * The actions on one queued run: the verbs that answer at once, a person's override of the overlap wait, and the answer a person gives the run waiting on them.
 */
import { AnswerNotDelivered } from "../pool/pool.ts";
import { decisionWritingRoute, isDecisionWrite } from "../decisions/decision-writing-route.ts";
import { amend } from "../queue/queue-entries-and-outcomes.ts";
import { approve, startAnyway } from "../queue/queue-transitions.ts";
import type { Json } from "../board-routes/local-http.types.ts";
import { paneInputRoute } from "../pane-screen/pane-input-route.ts";
import { queueView } from "../queue-view/queue-view.ts";
import type { Board } from "./board-types.ts";
import { validChange } from "./saved-choice.ts";

type Reply = { answer: string; who?: string };

type AnswerFn = NonNullable<Board["pool"]["answer"]>;

/**
 * What one queued run's action does before the board's answer: the verbs that answer at once, the remove's refusal, and the retry's. Undefined when the run's own change is the one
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
export async function queueActionOf({ board, verb, key, body }: Readonly<{ board: Board; verb: string; key: string; body: Json }>): Promise<[number, unknown] | undefined> {
  const { store, pool } = board;
  if (verb === "answer") return answerRoute(board, key, body);
  if (verb === "input") return paneInputRoute(pool.typeIntoPane, key, body);
  if (isDecisionWrite(verb, body)) return decisionWritingRoute({ ...board, start: () => overrideOverlap({ board, key }), view: () => queueView(board) }, { verb, key, body });
  if (verb === "amend") store.set(amend(store.get(), key, validChange(body, ["model", "effort"])));
  const refused = verb === "remove" ? await refusalOf(() => pool.remove(key)) : verb === "retry" ? await retryRun(pool, key) : undefined;
  if (refused !== undefined) return refused;
  await queueMutationOf({ board, verb, key });
  return undefined;
}

async function retryRun(pool: Board["pool"], key: string): Promise<[number, unknown] | undefined> {
  const retry = pool.retry;
  if (retry === undefined) throw new Error("this board takes no retry");
  return refusalOf(() => retry.call(pool, key));
}

/** Run `act`: the 409 that says why when it refuses, or undefined when it did what was asked. */
async function refusalOf(act: () => Promise<void>): Promise<[number, unknown] | undefined> {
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
 * ticket before it writes, and Discard drops the proposal the queue holds (A11-91). Only a person's request does either.
 *
 * @param parts what the change acts on
 * @param parts.board the board the run is on
 * @param parts.verb the run's action, from the path
 * @param parts.key the run's key
 */
async function queueMutationOf({ board, verb, key }: Readonly<{ board: Board; verb: string; key: string }>): Promise<void> {
  const { store, pool, now } = board;
  if (verb === "approve") store.set(approve(store.get(), key, now()));
  if (verb === "respond") await pool.respond(key);
  if (verb === "talk") pool.talk?.(key);
  if (verb === "start-anyway") await overrideOverlap({ board, key });
  if (verb === "stop") pool.stop(key);
  if (verb === "close") await pool.close(key);
  if (verb === "dismiss") await pool.dismiss(key);
  if (verb === "apply-edit") await pool.applyEdit(key);
  if (verb === "discard-edit") pool.discardEdit(key);
}

/**
 * A person's override of the overlap wait, which the board records on the run and logs (A11-125).
 *
 * @param parts what the override acts on
 * @param parts.board the board the run is on
 * @param parts.key the run's key
 */
async function overrideOverlap({ board, key }: Readonly<{ board: Board; key: string }>): Promise<void> {
  const { store, now } = board;
  store.set(startAnyway(store.get(), key, now()));
  process.stderr.write(`ticket:serve: ${key} starts anyway: a person overrode its overlap with ${store.get().entries.find((e) => e.ticket.key === key)?.overlapOverride?.holder ?? "a run"}\n`);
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
  if (typeof body.answer !== "string") throw new Error("answer must be the text of the person's answer");
  if (body.who !== undefined && typeof body.who !== "string") throw new Error("who must be the name the answer is recorded under");
  return { answer: body.answer, ...(body.who === undefined ? {} : { who: body.who }) };
}

async function answeredOrNotDelivered({ board, answer, key, reply }: Readonly<{ board: Board; answer: AnswerFn; key: string; reply: Reply }>): Promise<[number, unknown]> {
  try {
    const answered = await answerRun({ board, answer, key, reply });
    return [200, { ...queueView(board), ...answered }];
  } catch (error) {
    if (!(error instanceof AnswerNotDelivered)) throw error;
    return notDelivered(board, error);
  }
}

function notDelivered(board: Board, error: AnswerNotDelivered): [number, unknown] {
  board.wake();
  return [502, { error: error.message, written: true, delivered: false }];
}

async function answerRun({ board, answer, key, reply }: Readonly<{ board: Board; answer: AnswerFn; key: string; reply: Reply }>) {
  const answered = await answer.call(board.pool, key, reply);
  board.wake();
  return answered;
}
