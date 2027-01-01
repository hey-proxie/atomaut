// @ts-check
/** module: the board's writes of a ticket's Decisions that a person asks for over the API: `decision`, and a `start-anyway` that gives a reason (HEY-297) */
import { attempt, attemptAsync, messageOf } from "../../lib/attempt.ts";
import { markOverruled } from "../auto-answers/record.ts";
import { decideWithFindings } from "../board-filing/into-ticket/decide-findings.ts";
import { decisionLanded } from "../pool-ticket-text/pool-decisions-change.ts";
import { boardRecorderOf } from "./board-records.ts";
import { decisionRoute } from "./decision-route.ts";
import type { DecisionDependencies } from "./decision-route.types.ts";
import type { DecisionBoard, WritingRequest } from "./decision-writing-route.types.ts";
import { startAnywayRoute } from "./start-anyway-route.ts";

/**
 * Whether the request writes a ticket's Decisions on a person's behalf: the `decision` route, and a `start-anyway` (the path's `verb`) whose `body` gives a reason. PURE.
 * @param verb the route the request asks for
 * @param body the request's JSON body
 */
export const isDecisionWrite = (verb: string, body: Readonly<Record<string, unknown>>): boolean => verb === "decision" || (verb === "start-anyway" && body.reason !== undefined);

/**
 * The board's two writes of a ticket's Decisions that a person asks for, by the path's `verb`: `decision`, and a `start-anyway` that gives a `reason`, which answers the queue with what was done. `key` and `body`
 * are the request's, `board` what it acts on.
 * @param board what the writes act on
 * @param request the route, the ticket's key and the JSON body
 */
export async function decisionWritingRoute(board: DecisionBoard, request: WritingRequest): Promise<[number, unknown]> {
  const { verb, key, body } = request;
  const { source, now, store } = board;
  const dependencies: DecisionDependencies = { source, now, landed: (written) => store.set(decisionLanded(store.get(), written, now())),
    recorded: boardRecorderOf(store) };
  if (verb === "decision") return tellSession(board, key, noteOverrule(board, request, await decided(board, dependencies, request)));
  const [status, done] = await startAnywayRoute({ ...dependencies, queue: () => store.get(), start: board.start }, key, body);
  if (status !== 200) return [status, done];
  board.wake();
  return [200, { ...board.view(), ...(done as object) }];
}

/**
 * The decision of `request` recorded, with the held findings its body names when it names any (HEY-674).
 * @param board what holds the state directory, the clock and the queue
 * @param board.settings the board's settings, for its state directory
 * @param board.now the board's clock
 * @param board.store the queue
 * @param dependencies what the decision is recorded through
 * @param request the ticket's key and the JSON body
 * @param request.key the ticket's key
 * @param request.body the request's JSON body
 */
function decided({ settings, now, store }: DecisionBoard, dependencies: DecisionDependencies, { key, body }: WritingRequest): Promise<[number, unknown]> {
  if (body.findings === undefined) return decisionRoute(dependencies, key, body);
  return decideWithFindings({ decisions: dependencies, board: { stateDir: settings.stateDir, now, queue: () => store.get() } }, key, body);
}

/**
 * `answered`, the decision route's, with what became of telling the ticket's live session of a decision that was recorded (HEY-629). The decision is in the ticket by now, so nothing here fails the write.
 *
 * @param board what can tell a run's session
 * @param board.tellDecision the pool's telling, which a board whose pool has none leaves out
 * @param key the ticket's key
 * @param answered the decision route's status and body
 */
async function tellSession({ tellDecision }: DecisionBoard, key: string, answered: [number, unknown]): Promise<[number, unknown]> {
  const [status, body] = answered;
  if (status !== 200 || tellDecision === undefined) return answered;
  const told = await attemptAsync(() => tellDecision(key));
  if (!told.ok) process.stderr.write(`ticket:serve: ${key}: its run could not be told of its new Decision: ${messageOf(told.error)}\n`);
  const session = told.ok ? told.value : { kind: "not-told", why: messageOf(told.error).split("\n", 1)[0] };
  return [status, { ...(body as object), session }];
}

/**
 * `answered`, the decision route's, once a recorded overrule is marked in the record of automatic answers: the run may have left the board, or answered a later question, and no change of the queue says it then (HEY-52).
 *
 * @param board what holds the state directory and the clock
 * @param board.settings the board's settings, for its state directory
 * @param board.now the board's clock
 * @param request the ticket's key and the JSON body
 * @param request.key the ticket's key
 * @param request.body the request's JSON body
 * @param answered the decision route's status and body
 */
function noteOverrule({ settings, now }: DecisionBoard, { key, body }: WritingRequest, answered: [number, unknown]): [number, unknown] {
  if (answered[0] !== 200) return answered;
  const marked = attempt(() => markOverruled(settings.stateDir, key, { text: String(body.text), now: now() }));
  if (!marked.ok) process.stderr.write(`ticket:serve: ${key}: its automatic answer could not be marked overruled: ${messageOf(marked.error)}\n`);
  return answered;
}
