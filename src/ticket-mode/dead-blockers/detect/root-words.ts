// @ts-check
/** Why a root holds the tickets it holds, and the calls that end it. */
import { unlinkCall } from "../../queue/waits/unlink-call.ts";
import type { Death, Edge, Graph, Held, Root, Stuck } from "../detect.types.ts";
import { addUnseen, byKey, nextOf } from "./graph-steps.ts";

/**
 * The keys joined as a sentence: `A`, `A and B`, `A, B and C`.
 * @param names what to join
 */
const joined = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/**
 * The root of `stuck`, with why it holds `held` and the call that ends it.
 * @param graph the tickets reached
 * @param stuck a dead ticket or a loop
 * @param held the waiting tickets it holds
 */
export function rootOf(graph: Graph, stuck: Stuck, held: readonly Held[]): Omit<Root, "held"> {
  const [key] = stuck.members;
  const names = joined(held.map((each) => (each.through === null ? each.key : `${each.key} (through ${each.through})`)));
  const waits = held.length === 1 ? "waits" : "wait";
  if (stuck.death === undefined) return loopRoot(graph, key, `${names} ${waits} on a loop, which nothing ends`);
  return { key, reason: `${names} ${waits} on ${key}, which nobody is working on: ${stuck.death.why}`, act: deathAct(graph, key, stuck.death) };
}

/**
 * The calls that end the wait on the dead ticket `key`: start it, unlink it from the tickets it blocks directly, or close it.
 * @param graph the tickets reached
 * @param key the dead ticket
 * @param death why it is dead
 */
function deathAct(graph: Graph, key: string, death: Death): string {
  if (death.missing) return queueAgainAct(graph, key);
  const blocked = [...graph].filter(([, verdict]) => nextOf(verdict).some((edge) => edge.blocks && edge.key === key)).map(([waiter]) => waiter).toSorted(byKey);
  const unlinks = blocked.map((waiter) => unlinkCall(key, waiter)).join(" and ");
  const close = `set_state(key: "${key}", state: "<Done or Canceled>", reason: "<why>", confirm: true) closes it`;
  const calls = [death.start, unlinks === "" ? null : `${unlinks} removes the wait`, death.start === null ? null : close];
  return calls.filter((call) => call !== null).join("; or ");
}

/**
 * The calls that drop a wait on a ticket the tracker does not have: `unlink` is refused for it, so each run that waits on it is taken off the board and queued again.
 * @param graph the tickets reached
 * @param key the missing ticket
 */
function queueAgainAct(graph: Graph, key: string): string {
  const waiters = [...graph].filter(([, verdict]) => nextOf(verdict).some((edge) => edge.key === key)).map(([waiter]) => waiter).toSorted(byKey);
  return waiters.map((waiter) => `remove(key: "${waiter}", confirm: true) then queue(keys: ["${waiter}"])`).join(" and ") + " drops the wait";
}

/**
 * A loop's root: the way round it from its smallest key, and the `unlink` of one relation of it.
 * @param graph the tickets reached
 * @param start the loop's smallest key
 * @param lead who waits on it
 */
function loopRoot(graph: Graph, start: string, lead: string): Omit<Root, "held"> {
  const way = wayRound(graph, start);
  const relation = way.findIndex((edge) => edge.blocks);
  const act = relation === -1 ? `set_state one ticket of the loop to Canceled, with a reason and confirm: true, to break it`
    : `${unlinkCall(way[relation].key, relation === 0 ? start : way[relation - 1].key)} breaks the loop`;
  return { key: start, reason: `${lead}: ${[start, ...way.map(({ key }) => key)].join(" → ")} (each waits on the next)`, act };
}

/**
 * The waits that leave `at` in `graph`. PURE.
 * @param graph the tickets reached
 * @param at the ticket the waits leave
 */
const onwardOf = (graph: Graph, at: string): readonly Edge[] => nextOf(graph.get(at));

/**
 * The waits of a shortest way from `start` back to itself.
 * @param graph the tickets reached
 * @param start a ticket of a loop
 */
function wayRound(graph: Graph, start: string): readonly Edge[] {
  const ways = new Map(nextOf(graph.get(start)).map((edge) => [edge.key, [edge]]));
  for (const [at, way] of ways) {
    if (at === start) return way;
    for (const edge of onwardOf(graph, at)) addUnseen(ways, edge.key, [...way, edge]);
  }
  return [];
}
