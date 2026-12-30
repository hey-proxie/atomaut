// @ts-check
/** PURE, and it uses no Node API, since the Runs page runs it in the browser. */
import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import { blockersHolding, runStatus, stackedOn } from "../pull-status-and-notes/status-and-holds.ts";
import { stackWaitNote } from "../steps/stack-wait.ts";
import type { ViewEntry } from "../view-types-and-filters.ts";
import type { Graph, KeyLength } from "./critical-path.types.ts";

/** The statuses of a run with nothing left to do: it holds up no other run. Checked found nothing to change. */
const OVER: ReadonlySet<string> = new Set(["completed", "cancelled", "checked"]);

/** The fewest runs a chain needs to be a path: a run alone decides nothing beyond itself. */
const SHORTEST_PATH = 2;

/** Whether `entry` was queued no earlier than `other`: a run with no time reads as queued first. */
const isQueuedNoEarlier = (entry: ViewEntry, other: ViewEntry): boolean => (entry.queuedAt ?? 0) >= (other.queuedAt ?? 0);

/** The chain through a run: the longest chain up to it (`upTo`, the run last), then the longest on from it (`onFrom`, the run last), first run first. */
const throughRun = (upTo: readonly string[], onFrom: readonly string[]): readonly string[] => [...upTo, ...onFrom.toReversed().slice(1)];

/** The paths of each queue read, kept so a page of notes works them out once per read (each read of the queue is a new entries array, so a stale one is never reused). */
const pathsByRead = new WeakMap<readonly ViewEntry[], ReadonlyMap<string, readonly string[]>>();

/**
 * The line a run on the critical path shows, such as "On the critical path: A11-500 → A11-501 → A11-502", or null when it is on none. Its answer depends on its arguments alone; the paths are worked out once per queue read.
 *
 * @param entry the run to show the line for
 * @param entries every run on the board, as the queue read them
 */
export function criticalPathNote(entry: ViewEntry, entries: readonly ViewEntry[]): string | null {
  let paths = pathsByRead.get(entries);
  if (paths === undefined) {
    paths = criticalPaths(entries);
    pathsByRead.set(entries, paths);
  }
  const chain = newestRuns(entries).get(entry.ticket.key) === entry ? paths.get(entry.ticket.key) : undefined;
  return chain === undefined ? null : `On the critical path: ${chain.join(" → ")}`;
}

/**
 * Each ticket's newest run, by key: an older run of the ticket (one that crashed or failed before it was queued again) stands for nothing on the path.
 *
 * @param entries every run on the board
 */
function newestRuns(entries: readonly ViewEntry[]): ReadonlyMap<string, ViewEntry> {
  const newest = new Map<string, ViewEntry>();
  for (const entry of entries) {
    const known = newest.get(entry.ticket.key);
    if (known === undefined || isQueuedNoEarlier(entry, known)) newest.set(entry.ticket.key, entry);
  }
  return newest;
}

/**
 * The critical path through each run that is on one, by its key: the longest chain of runs still to finish in the set of runs its blockers join it to, first run first. A run on a cycle of blockers is on none. A run is on
 * it when the longest chain through it is as long as the longest in its set, and that set's longest chain has two runs or more. Where chains tie, each run on one is on the path,
 * and the chain given for it is the one through it. A run on no path has no entry. PURE.
 *
 * @param entries every run on the board
 */
export function criticalPaths(entries: readonly ViewEntry[]): ReadonlyMap<string, readonly string[]> {
  const graph = graphOf(entries);
  const upTo = longestChains(graph.keys, graph.after);
  const onFrom = longestChains(graph.keys, graph.before);
  const chains = new Map(graph.keys.map((key) => [key, throughRun(upTo.get(key) ?? [], onFrom.get(key) ?? [])]));
  const longest = longestBySet(graph, (key) => chains.get(key)?.length ?? 0);
  return new Map(graph.keys.flatMap((key) => {
    const chain = chains.get(key) ?? [];
    return chain.length >= SHORTEST_PATH && chain.length === longest.get(key) ? [[key, chain] as const] : [];
  }));
}

/**
 * The runs still to finish on the board, each ticket's newest alone and none on a cycle of blockers, and the blockers between them.
 *
 * @param entries every run on the board
 */
function graphOf(entries: readonly ViewEntry[]): Graph {
  const runs = newestRuns(entries).values().filter((entry) => !OVER.has(runStatus(entry, entries))).toArray();
  const open = new Set(runs.map(({ ticket }) => ticket.key));
  const waits = new Map(runs.map((entry) => [entry.ticket.key, blockersIn(entry, entries, open)]));
  const cycled = onCycles(waits);
  const keys = [...open].filter((key) => !cycled.has(key)).toSorted(compareCodeUnits);
  const after = new Map(keys.map((key) => [key, (waits.get(key) ?? []).filter((blocker) => !cycled.has(blocker))]));
  const before = new Map(keys.map((key) => [key, keys.filter((other) => after.get(other)?.includes(key))]));
  return { keys, after, before };
}

/** The keys among `waits` (each key to the keys it waits on) that lie on a cycle: a key that its own waits lead back to. `wait-cycles.ts` reports such a cycle, and its runs are on no path. */
function onCycles(waits: ReadonlyMap<string, readonly string[]>): ReadonlySet<string> {
  return new Set(waits.keys().filter((key) => isOnCycle(waits, key)));
}

function isOnCycle(waits: ReadonlyMap<string, readonly string[]>, start: string): boolean {
  const seen = new Set<string>();
  const next = [...(waits.get(start) ?? [])];
  for (let key = next.pop(); key !== undefined; key = next.pop()) {
    if (key === start) return true;
    next.push(...unseenWaits(waits, seen, key));
  }
  return false;
}

function unseenWaits(waits: ReadonlyMap<string, readonly string[]>, seen: Set<string>, key: string): readonly string[] {
  if (seen.has(key)) return [];
  seen.add(key);
  return waits.get(key) ?? [];
}

/**
 * The keys of the runs in `open` that `entry` cannot finish before, in key order, read with the board's own rules: the blockers that hold it, or would if it were not planning (`blockersHolding`, which drops a done or canceled one and keeps
 * one it was stopped for until that wait ends), the blockers it starts stacked on (`stackedOn`), and the run its open pull request is built on while that pull request still waits on it
 * (`stackWaitNote`). A stacked run is not held from starting, but its pull request merges only after its base's, so its base still decides when the set finishes.
 * A planned batch's order is written to the tracker as blockers (`batch-order.ts`), and a run that starts alone leaves its batch, so the blockers are what still joins a batch's runs once they start.
 *
 * @param entry the run whose blockers are read
 * @param entries every run on the board
 * @param open the keys of the runs still to finish
 */
function blockersIn(entry: ViewEntry, entries: readonly ViewEntry[], open: ReadonlySet<string>): string[] {
  const built = entry.stackBase === undefined || stackWaitNote(entry, entries) === null ? [] : [entry.stackBase.key];
  const keys = [...blockersHolding(entry, entries), ...stackedOn(entry, entries)].map(({ key }) => key);
  return [...new Set([...keys, ...built])].filter((key) => key !== entry.ticket.key && open.has(key)).toSorted(compareCodeUnits);
}

/**
 * The longest chain of runs that ends at each key, stepping back along `next` (from a key to the keys just before it in a chain), with the run itself last. A tie goes to the first in key order. The graph has
 * no cycle (`graphOf` leaves its runs out), so each chain is a run's own, whichever key the walk starts from.
 *
 * @param keys the keys to find a chain for, in key order
 * @param next the keys just before each key in a chain
 */
function longestChains(keys: readonly string[], next: ReadonlyMap<string, readonly string[]>): ReadonlyMap<string, readonly string[]> {
  const chains = new Map<string, readonly string[]>();
  for (const key of keys) chainEndingAt(key, next, chains);
  return chains;
}

function chainEndingAt(key: string, next: ReadonlyMap<string, readonly string[]>, chains: Map<string, readonly string[]>): readonly string[] {
  const known = chains.get(key);
  if (known !== undefined) return known;
  const chain = [...longestBefore(key, next, chains), key];
  chains.set(key, chain);
  return chain;
}

/**
 * The longest chain that ends at a key just before `key`, or none when no key comes before it.
 *
 * @param key the key whose preceding keys are read
 * @param next the keys just before each key in a chain
 * @param chains the chains found so far, by the key they end at
 */
function longestBefore(key: string, next: ReadonlyMap<string, readonly string[]>, chains: Map<string, readonly string[]>): readonly string[] {
  let best: readonly string[] = [];
  const preceding = next.get(key) ?? [];
  for (const other of preceding) {
    const chain = chainEndingAt(other, next, chains);
    if (chain.length > best.length) best = chain;
  }
  return best;
}

/**
 * The sets of keys joined by an edge either way, as the size of the longest chain in each key's set.
 *
 * @param graph the runs still to finish and the blockers between them
 * @param longest the length of the longest chain through a key
 */
function longestBySet(graph: Graph, longest: KeyLength): ReadonlyMap<string, number> {
  const sizes = new Map<string, number>();
  for (const start of graph.keys) {
    if (sizes.has(start)) continue;
    sizeSet(sizes, closureOf(graph, start), longest);
  }
  return sizes;
}

function sizeSet(sizes: Map<string, number>, members: ReadonlySet<string>, longest: KeyLength): void {
  const size = Math.max(...[...members].map(longest));
  for (const key of members) sizes.set(key, size);
}

function closureOf(graph: Graph, start: string): Set<string> {
  const members = new Set<string>();
  visitJoined(graph, members, start);
  return members;
}

/**
 * Adds `key` to `members`, then each key joined to it that is not yet there.
 *
 * @param graph the runs still to finish and the blockers between them
 * @param members the keys reached so far
 * @param key the key to add
 */
function visitJoined(graph: Graph, members: Set<string>, key: string): void {
  if (members.has(key)) return;
  members.add(key);
  for (const other of joinedTo(graph, key)) visitJoined(graph, members, other);
}

/**
 * The keys joined to `key` by an edge either way.
 *
 * @param graph the runs still to finish and the blockers between them
 * @param key the key whose edges are read
 */
function joinedTo(graph: Graph, key: string): readonly string[] {
  return [...(graph.after.get(key) ?? []), ...(graph.before.get(key) ?? [])];
}
