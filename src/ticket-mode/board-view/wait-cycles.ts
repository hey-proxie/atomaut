// @ts-check
/**
 * Like the rest of `board-view/`, this file is sent to the browser as one script with its relative imports dropped.
 */
import { overlapHolders } from "./overlap-hold.ts";
import { waitsOn } from "./pull-status-and-notes.ts";
import type { ViewEntry } from "./view-types-and-filters.ts";
import { declaredWaits } from "./waits-on.ts";

/** Why one ticket cannot go on until another does. */
export type WaitEdgeKind = "blocked-by" | "files" | "waits-on";

/** `from` cannot go on until `to` does, for the reason `kind` says. */
export type WaitEdge = Readonly<{ from: string; to: string; kind: WaitEdgeKind }>;

/**
 * Tickets that wait on each other: their keys sorted (`keys`), one loop through them that starts at the smallest key (`loop`, such as `A11-229 → A11-231 → A11-229`), every edge between them (`edges`), and an `id`, the
 * keys joined by commas. The id leaves the kinds out, so a cycle the board breaks in part is still the same cycle.
 */
export type WaitCycle = Readonly<{ id: string; keys: readonly string[]; loop: readonly string[]; edges: readonly WaitEdge[] }>;

/**
 * Where a ticket comes in a loop, so the edges of a cycle are worded in the order of its loop; a ticket the loop does not pass comes last.
 * @param loop the keys of a loop, in order
 * @param key the ticket to place
 */
const along = (loop: readonly string[], key: string): number => (loop.includes(key) ? loop.indexOf(key) : loop.length);

/** The cycles last found for each queue, so a card asking of every row walks the board once. The queue is immutable, so its answer is too. */
const cyclesOf = new WeakMap<readonly ViewEntry[], readonly WaitCycle[]>();

/**
 * The sentence the comment and the banner say of a cycle: its loop, then each edge in words. `Wait cycle A11-229 → A11-231 → A11-229: A11-229 is held behind A11-231's files; A11-231's worker waits on A11-229.` PURE.
 * @param cycle the cycle to put in words
 */
export const cycleSentence = (cycle: WaitCycle): string => `Wait cycle ${cycle.loop.join(" → ")}: ${cycle.edges.map(edgeWords).join("; ")}.`;

/**
 * What one edge says, in words: `A11-229 is held behind A11-231's files`.
 * @param edge the edge to put in words
 * @param edge.from the ticket that cannot go on
 * @param edge.to the ticket it cannot go on without
 * @param edge.kind the reason the edge holds, one of the three kinds
 */
function edgeWords({ from, to, kind }: WaitEdge): string {
  if (kind === "blocked-by") return `${from} is blocked by ${to}`;
  if (kind === "files") return `${from} is held behind ${to}'s files`;
  return `${from}'s worker waits on ${to}`;
}

/**
 * The line a card of a ticket in a wait cycle shows, `in a wait cycle: A11-229 → A11-231 → A11-229`, or null for a ticket in none. PURE.
 * @param entry the card's ticket
 * @param entries every ticket on the board
 */
export function cycleNote(entry: ViewEntry, entries: readonly ViewEntry[]): string | null {
  const cycle = waitCycles(entries).find(({ keys }) => keys.includes(entry.ticket.key));
  return cycle === undefined ? null : `in a wait cycle: ${cycle.loop.join(" → ")}`;
}

/**
 * Every wait cycle among the tickets on the board, the one with the smallest key first. Empty when there is none. PURE.
 * @param entries every ticket on the board
 */
export function waitCycles(entries: readonly ViewEntry[]): readonly WaitCycle[] {
  const known = cyclesOf.get(entries);
  if (known !== undefined) return known;
  const edges = edgesOf(entries);
  const cycles = componentsOf(edges).map((members) => cycleOf(members, edges)).sort((a, b) => (a.id < b.id ? -1 : 1));
  cyclesOf.set(entries, cycles);
  return cycles;
}

function cycleOf(members: readonly string[], edges: readonly WaitEdge[]): WaitCycle {
  const keys = [...members].sort();
  const inside = new Set(keys);
  const between = edges.filter(({ from, to }) => inside.has(from) && inside.has(to));
  const loop = loopThrough(keys[0], between);
  return { id: keys.join(","), keys, loop, edges: between.sort((a, b) => along(loop, a.from) - along(loop, b.from) || (a.from + a.to + a.kind < b.from + b.to + b.kind ? -1 : 1)) };
}

/**
 * Every edge between tickets on the board, each once. A `files` edge counts the hold without the exemption a holder that waits on A's ticket gets, so the hold the exemption lifts is still seen.
 * A fleet job or a CI run names no ticket, so it adds no edge.
 * @param entries every ticket on the board
 */
function edgesOf(entries: readonly ViewEntry[]): WaitEdge[] {
  const onBoard = new Set(entries.map(({ ticket }) => ticket.key));
  const found = new Map<string, WaitEdge>();
  const add = (from: string, to: string, kind: WaitEdgeKind): void => {
    if (from !== to && onBoard.has(to)) found.set(`${from}\0${to}\0${kind}`, { from, to, kind });
  };
  for (const entry of entries) addWaitsOf(entry, entries, add);
  for (const [from, keys] of declaredWaits(entries)) for (const key of keys) add(from, key, "waits-on");
  return [...found.values()];
}

function addWaitsOf(entry: ViewEntry, entries: readonly ViewEntry[], add: (from: string, to: string, kind: WaitEdgeKind) => void): void {
  const from = entry.ticket.key;
  if (entry.phase !== "queued") return;
  for (const { key } of waitsOn(entry, entries)) add(from, key, "blocked-by");
  for (const key of overlapHolders(entry, entries)) add(from, key, "files");
}

type TarjanState = {
  next: ReadonlyMap<string, readonly string[]>;
  index: Map<string, number>;
  low: Map<string, number>;
  open: string[];
  onOpen: Set<string>;
  found: string[][];
};

/**
 * The strongly connected components of the graph that hold two tickets or more, by Tarjan's walk.
 * @param edges every edge between tickets on the board
 */
function componentsOf(edges: readonly WaitEdge[]): string[][] {
  const next = new Map<string, string[]>();
  for (const { from, to } of edges) next.set(from, [...(next.get(from) ?? []), to]);
  const state: TarjanState = { next, index: new Map<string, number>(), low: new Map<string, number>(), open: [], onOpen: new Set<string>(), found: [] };
  for (const node of next.keys()) if (!state.index.has(node)) visit(node, state);
  return state.found;
}

function visit(node: string, state: TarjanState): void {
  state.index.set(node, state.index.size);
  state.low.set(node, state.index.get(node) ?? 0);
  state.open.push(node);
  state.onOpen.add(node);
  followEdges(node, state);
  if (state.low.get(node) !== state.index.get(node)) return;
  const members = popComponent(node, state);
  if (members.length > 1) state.found.push(members);
}

function followEdges(node: string, state: TarjanState): void {
  for (const to of state.next.get(node) ?? []) {
    if (!state.index.has(to)) {
      visit(to, state);
      state.low.set(node, Math.min(state.low.get(node) ?? 0, state.low.get(to) ?? 0));
    } else if (state.onOpen.has(to)) {
      state.low.set(node, Math.min(state.low.get(node) ?? 0, state.index.get(to) ?? 0));
    }
  }
}

function popComponent(node: string, state: TarjanState): string[] {
  const members: string[] = [];
  for (let member = state.open.pop(); member !== undefined; member = state.open.pop()) {
    members.push(member);
    if (member === node) break;
  }
  for (const member of members) state.onOpen.delete(member);
  return members;
}

/**
 * The shortest loop from `start` back to itself over `edges`, as the keys it passes with `start` at both ends. The edges are those of one component, so there is always one.
 * @param start the key the loop starts and ends at
 * @param edges the edges the loop may follow
 */
function loopThrough(start: string, edges: readonly WaitEdge[]): string[] {
  const came = new Map<string, string>();
  const queue = [start];
  for (let node = queue.shift(); node !== undefined; node = queue.shift()) {
    if (edges.some(({ from, to }) => from === node && to === start)) return [...pathTo(node, came), start];
    edges.forEach(({ from, to }) => { if (from === node && !came.has(to)) { came.set(to, node); queue.push(to); } });
  }
  return [start, start];
}

/**
 * The keys from the start of a search to `node`, by the nodes each was reached from.
 * @param node the key the path ends at
 * @param came the node each reached key was reached from
 */
function pathTo(node: string, came: ReadonlyMap<string, string>): string[] {
  const path = [node];
  for (let from = came.get(node); from !== undefined; from = came.get(from)) path.unshift(from);
  return path;
}
