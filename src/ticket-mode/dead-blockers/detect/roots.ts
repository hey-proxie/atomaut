// @ts-check
/** The roots of the graph: the dead tickets and the loops that hold queued tickets. */
import type { Graph, Held, Root, Stuck } from "../detect.types.ts";
import { addUnseen, byKey, nextOf } from "./graph-steps.ts";
import { rootOf } from "./root-words.ts";

/**
 * The roots of `graph` that hold at least one of the `queued` tickets, by key.
 * @param graph the tickets reached
 * @param queued the queued tickets' keys, in order
 */
export function rootsOf(graph: Graph, queued: readonly string[]): Root[] {
  const reached = new Map(queued.map((key) => [key, reachedFrom(graph, key)]));
  const roots = stuckIn(graph).map((stuck) => {
    const held = queued.flatMap((key) => heldThrough(stuck, key, reached.get(key) ?? new Map()));
    return { ...rootOf(graph, stuck, held), held };
  });
  return roots.filter(({ held }) => held.length > 0).toSorted((a, b) => byKey(a.key, b.key));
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
 * The queued ticket `key` as `stuck` holds it, or nothing when it does not.
 * @param stuck a dead ticket or a loop
 * @param key the queued ticket
 * @param first what it reaches, with the first ticket on the way
 */
function heldThrough(stuck: Stuck, key: string, first: ReadonlyMap<string, string>): Held[] {
  if (stuck.members.includes(key)) return [{ key, through: null }];
  const hit = [...first].find(([reached]) => stuck.members.includes(reached));
  if (hit === undefined) return [];
  const [reached, via] = hit;
  return [{ key, through: via === reached ? null : via }];
}
