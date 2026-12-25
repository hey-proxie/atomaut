// @ts-check
/** module: the board's writes of a ticket's Decisions that a person asks for over the API: `decision`, and a `start-anyway` that gives a reason (HEY-297) */
import { type DecisionDeps, decisionRoute } from "./decision-route.ts";
import { decisionLanded } from "../pool-ticket-text/pool-decisions-change.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { withBoardRecord } from "./board-records.ts";
import { startAnywayRoute } from "./start-anyway-route.ts";

/** Whether the request writes a ticket's Decisions on a person's behalf: the `decision` route, and a `start-anyway` (the path's `verb`) whose `body` gives a reason. PURE. */
export const writesDecisions = (verb: string, body: Readonly<Record<string, unknown>>): boolean => verb === "decision" || (verb === "start-anyway" && body.reason !== undefined);

/** What the two routes that write a ticket's Decisions read of the board: its tracker, clock and queue, how it starts a run past its overlap, wakes its pool and words its queue for the page. */
export type DecisionBoard = Readonly<{
  source: DecisionDeps["source"]; now: () => number; store: Readonly<{ get: () => Queue; set: (queue: Queue) => void }>;
  start: (key: string) => Promise<void>; wake: () => void; view: () => object;
}>;

/**
 * The board's two writes of a ticket's Decisions that a person asks for, by the path's `verb`: `decision`, and a `start-anyway` that gives a `reason`, which answers the queue with what was done. `key` and `body`
 * are the request's, `board` what it acts on.
 */
export async function decisionWritingRoute(board: DecisionBoard, { verb, key, body }: Readonly<{ verb: string; key: string; body: Readonly<Record<string, unknown>> }>): Promise<[number, unknown]> {
  const { source, now, store } = board;
  const deps = { source, now, landed: (written: Parameters<NonNullable<DecisionDeps["landed"]>>[0]) => store.set(decisionLanded(store.get(), written, now())),
    recorded: (of: string, text: string) => store.set(withBoardRecord(store.get(), of, text)) };
  if (verb === "decision") return decisionRoute(deps, key, body);
  const [status, done] = await startAnywayRoute({ ...deps, queue: () => store.get(), start: board.start }, key, body);
  if (status !== 200) return [status, done];
  board.wake();
  return [200, { ...board.view(), ...(done as object) }];
}
