// @ts-check
/** The roots of the graph: the dead tickets and the loops that hold queued tickets. */
import type { Graph, Held, Root, Stuck, Whereabouts } from "../detect.types.ts";
import { addUnseen, byKey, nextOf } from "./graph-steps.ts";
import { rootOf } from "./root-words.ts";

/**
 * The roots of `graph` that hold at least one of the `waiters`, by key, less the loops that are wait cycles ({@link isWaitCycle}).
 * @param graph the tickets reached
 * @param waiters the waiting tickets' keys, in order
 * @param where which tickets are on the board, and which of those run with a declared wait
 */
export function rootsOf(graph: Graph, waiters: readonly string[], where: Whereabouts): Root[] {
  const reached = new Map(waiters.map((key) => [key, reachedFrom(graph, key)]));
  const roots = stuckIn(graph).filter((stuck) => !isWaitCycle(stuck, where)).map((stuck) => {
    const held = waiters.flatMap((key) => heldThrough(stuck, key, reached.get(key) ?? new Map()));
    return { ...rootOf(graph, stuck, held), held };
  });
  return roots.filter(({ held }) => held.length > 0).toSorted((a, b) => byKey(a.key, b.key));
}

/**
 * Whether `stuck` is a loop the board's own pass for wait cycles ends (`wait-cycles.ts`): one through a run whose worker declared a wait, every ticket of it on the board, which is all that pass looks at.
 * @param stuck a dead ticket or a loop
 * @param stuck.death why a dead ticket is dead; a loop has none
 * @param stuck.members the tickets of it
 * @param where which tickets are on the board, and which of those run with a declared wait
 * @param where.atWork the tickets whose running worker declared a wait
 * @param where.offBoard the tickets reached that have no run
 */
function isWaitCycle({ death, members }: Stuck, { atWork, offBoard }: Whereabouts): boolean {
  return death === undefined && members.some((key) => atWork.has(key)) && members.every((key) => !offBoard.has(key));
}

/**
 * The tickets `from` reaches by one wait or more, each with the first ticket on a shortest way there.
 * @param graph the tickets reached
 * @param from the ticket the walk starts at
 */
function reachedFrom(graph: Graph, from: string): Map<string, string> {
  const first = new Map(nextOf(graph.get(from)).map(({ key }) => [key, key]));
  for (const [at, via] of first) {
    const next = nextOf(graph.get(at));
    for (const { key } of next) addUnseen(first, key, via);
  }
  return first;
}

/**
 * The dead tickets and the loops of `graph`.
 * @param graph the tickets reached
 */
function stuckIn(graph: Graph): Stuck[] {
  const dead = deadTickets(graph);
  const reached = new Map(graph.keys().map((key) => [key, reachedFrom(graph, key)]));
  const looping = graph.keys().filter((key) => reached.get(key)?.has(key)).toArray().toSorted(byKey);
  const loops: string[][] = [];
  for (const key of looping) {
    const loop = loops.find(([first]) => reached.get(first)?.has(key) && reached.get(key)?.has(first));
    if (loop === undefined) loops.push([key]);
    else loop.push(key);
  }
  return [...dead, ...loops.map((members) => ({ members }))];
}

/**
 * The dead tickets of `graph`, each as a set of its own.
 * @param graph the tickets reached
 */
function deadTickets(graph: Graph): Stuck[] {
  const dead: Stuck[] = [];
  for (const [key, verdict] of graph) {
    if (verdict.kind === "dead") dead.push({ members: [key], death: verdict });
  }
  return dead;
}

/**
 * The waiting ticket `key` as `stuck` holds it, or nothing when it does not.
 * @param stuck a dead ticket or a loop
 * @param key the waiting ticket
 * @param first what it reaches, with the first ticket on the way
 */
function heldThrough(stuck: Stuck, key: string, first: ReadonlyMap<string, string>): Held[] {
  if (stuck.members.includes(key)) return [{ key, through: null }];
  const hit = [...first].find(([reached]) => stuck.members.includes(reached));
  if (hit === undefined) return [];
  const [reached, via] = hit;
  return [{ key, through: via === reached ? null : via }];
}
