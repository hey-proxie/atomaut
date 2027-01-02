// @ts-check
/**
 * Which blockers of waiting tickets nobody is working on (HEY-263). PURE.
 *
 * The walk starts at every run that waits, a queued one and a starting or running one whose worker declared a wait on other tickets (HEY-666), and follows each ticket that `waitsOn` says still holds it, and on through what those wait on. A ticket is ALIVE when something will move it by itself, FOLLOWED when its own wait is what
 * matters, DEAD when nothing will, and UNKNOWN when the board cannot tell. A dead ticket is a root, and so is a loop of tickets that reach themselves. `sweep.ts` reads the tracker for the off-board tickets the walk reaches.
 */
import { declaredWaits } from "../board-view/waits-on.ts";
import { type Entry, find } from "../queue/queue-entries-and-outcomes.ts";
import type { Board, Edge, Graph, ReachState, Walk } from "./detect.types.ts";
import { byKey, nextOf } from "./detect/graph-steps.ts";
import { rootsOf } from "./detect/roots.ts";
import { offBoardVerdict, onBoardVerdict } from "./detect/ticket-verdicts.ts";

/** The target of every signal of a dead blocker starts with this: what tells its `long-wait` items from another source's. */
export const DEAD_BLOCKER_TARGET = "dead-blocker:";

/**
 * The walk of the waits of every waiting run of `board`, with the roots that hold them. PURE.
 * @param board the queue, the facts of off-board tickets and the ticket label
 */
export function walkWaits(board: Board): Walk {
  const offBoard = new Set<string>();
  const declared = waitsOnOthers(board.queue.entries);
  const waiters = board.queue.entries.filter((entry) => entry.phase === "queued" || declared.has(entry.ticket.key)).map(({ ticket }) => ticket.key).toSorted(byKey);
  const graph: Graph = new Map();
  reach(board, waiters, { graph, offBoard, declared });
  const unknown = new Set([...graph].filter(([, verdict]) => verdict.kind === "unknown").map(([key]) => key));
  return { roots: rootsOf(graph, waiters, { atWork: new Set(declared.keys()), offBoard }), offBoard, unknown };
}

/** The tickets other than its own that the worker of each run of `entries` declared a wait on, by the run's ticket; a run with none is left out. A wait on its own pull request is no wait on another ticket, as for the wait cycles. */
function waitsOnOthers(entries: readonly Entry[]): ReadonlyMap<string, readonly string[]> {
  const others = new Map<string, readonly string[]>();
  for (const [key, on] of declaredWaits(entries)) {
    const elsewhere = on.filter((each) => each !== key);
    if (elsewhere.length > 0) others.set(key, elsewhere);
  }
  return others;
}

/**
 * Judge every ticket the walk reaches from `waiters`, each once, so a loop ends it.
 * @param board what the walk reads
 * @param waiters the waiting tickets' keys
 * @param walked collects the tickets reached, and those of them off the board
 */
function reach(board: Board, waiters: readonly string[], walked: ReachState): void {
  const toJudge: Edge[] = waiters.map((key) => ({ key, blocks: false }));
  let next = 0;
  while (next < toJudge.length) {
    toJudge.push(...judge(board, walked, toJudge[next]));
    next += 1;
  }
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
  const verdict = entry === undefined ? offBoardVerdict(board, edge) : onBoardVerdict(board, entry, { edge, declared: walked.declared.get(edge.key) });
  walked.graph.set(edge.key, verdict);
  return nextOf(verdict);
}
