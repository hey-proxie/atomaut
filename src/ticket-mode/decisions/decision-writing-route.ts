// @ts-check
/** module: the board's writes of a ticket's Decisions that a person asks for over the API: `decision`, and a `start-anyway` that gives a reason (HEY-297) */
import { decisionRoute } from "./decision-route.ts";
import type { DecisionDependencies } from "./decision-route.types.ts";
import { decisionLanded } from "../pool-ticket-text/pool-decisions-change.ts";
import { startAnywayRoute } from "./start-anyway-route.ts";
import type { DecisionBoard, WritingRequest } from "./decision-writing-route.types.ts";
import { boardRecorderOf } from "./board-records.ts";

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
  if (verb === "decision") return decisionRoute(dependencies, key, body);
  const [status, done] = await startAnywayRoute({ ...dependencies, queue: () => store.get(), start: board.start }, key, body);
  if (status !== 200) return [status, done];
  board.wake();
  return [200, { ...board.view(), ...(done as object) }];
}
