// @ts-check
/**
 * Which blockers of queued tickets nobody is working on (HEY-263). PURE.
 *
 * The walk starts at every queued run and follows each ticket that `waitsOn` says still holds it, and on through what those wait on. A ticket is ALIVE when something will move it by itself, FOLLOWED when its own wait is what
 * matters, DEAD when nothing will, and UNKNOWN when the board cannot tell. A dead ticket is a root, and so is a loop of tickets that reach themselves. `sweep.ts` reads the tracker for the off-board tickets the walk reaches.
 */
import { find } from "../queue/queue-entries-and-outcomes.ts";
import type { Board, Edge, Graph, ReachState, Walk } from "./detect.types.ts";
import { byKey, nextOf } from "./detect/graph-steps.ts";
import { rootsOf } from "./detect/stuck-tickets.ts";
import { offBoardVerdict, onBoardVerdict } from "./detect/ticket-verdicts.ts";

/** The target of every signal of a dead blocker starts with this: what tells its `long-wait` items from another source's. */
export const DEAD_BLOCKER_TARGET = "dead-blocker:";

/**
 * The walk of the waits of every queued run of `board`, with the roots that hold them. PURE.
 * @param board the queue, the facts of off-board tickets and the ticket label
 */
export function walkWaits(board: Board): Walk {
  const offBoard = new Set<string>();
  const queued = board.queue.entries.filter(({ phase }) => phase === "queued").map(({ ticket }) => ticket.key).toSorted(byKey);
  const graph = reach(board, queued, offBoard);
  const unknown = new Set([...graph].filter(([, verdict]) => verdict.kind === "unknown").map(([key]) => key));
  return { roots: rootsOf(graph, queued), offBoard, unknown };
}

/**
 * Every ticket the walk reaches from `queued`, each judged once, so a loop ends it. An off-board ticket reached is added to `offBoard`.
 * @param board what the walk reads
 * @param queued the queued tickets' keys
 * @param offBoard collects the off-board tickets reached
 */
function reach(board: Board, queued: readonly string[], offBoard: Set<string>): Graph {
  const graph: Graph = new Map();
  const toJudge: Edge[] = queued.map((key) => ({ key, blocks: false }));
  let next = 0;
  while (next < toJudge.length) {
    toJudge.push(...judge(board, { graph, offBoard }, toJudge[next]));
    next += 1;
  }
  return graph;
}

/**
 * Judge the ticket `edge` waits on, unless it was judged already (one that could not be is judged again by a later wait on it), and give the waits to follow from it.
 * @param board what the walk reads
 * @param walked the tickets reached so far, and those of them off the board
 * @param edge the wait that reached the ticket
 */
function judge(board: Board, walked: ReachState, edge: Edge): readonly Edge[] {
  if ((walked.graph.get(edge.key)?.kind ?? "unknown") !== "unknown") return [];
  const entry = find(board.queue, edge.key);
  if (entry === undefined && edge.state !== "unknown") walked.offBoard.add(edge.key);
  const verdict = entry === undefined ? offBoardVerdict(board, edge) : onBoardVerdict(board, entry, edge);
  walked.graph.set(edge.key, verdict);
  return nextOf(verdict);
}
