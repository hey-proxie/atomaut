/**
 * The import cycles in a tree, read from the importer map `check:changed` selects tests by (`scripts/rstest/import-graph.ts`). Every module in one cycle reaches every other, so a
 * change to any of them selects the tests of all of them; `packaging/row-mode-cycle.test.ts` holds row mode and the ticket side out of one (HEY-80). A one-way import selects as widely, so the same test
 * also holds what the ticket side reaches in row mode (HEY-91, ADR 0019's closure guard). PURE over the map: it reads no file.
 *
 * @module
 */

/** Each file mapped to what it imports, or to what imports it. */
// eslint-disable-next-line clean-code/ts-types-in-types-file -- import-cycles.test.ts pins this module to no import line, and the published package ships no types file beside it, so the type stays here
type Graph = ReadonlyMap<string, readonly string[]>;

/** Every file mapped to the files that import it directly: `ImporterMap` of `scripts/rstest/import-graph.ts`, declared here because the published package ships no `scripts/`. */
// eslint-disable-next-line clean-code/ts-types-in-types-file -- import-cycles.test.ts pins this module to no import line, and the published package ships no types file beside it, so the type stays here
export type ImporterMap = Graph;

/** The two kinds of module that may not share a cycle. */
// eslint-disable-next-line clean-code/ts-types-in-types-file -- import-cycles.test.ts pins this module to no import line, and the published package ships no types file beside it, so the type stays here
export interface Sides {
  isRowMode: (path: string) => boolean;
  isTicketSide: (path: string) => boolean;
}

/** One import of a row-mode module by a file the ticket side reaches. */
// eslint-disable-next-line clean-code/ts-types-in-types-file -- import-cycles.test.ts pins this module to no import line, and the published package ships no types file beside it, so the type stays here
export interface RowModeEdge {
  importer: string;
  imported: string;
}

/** A cycle that holds both sides: its ticket-side members, and one chain of imports from one of them through row mode and back to it. */
// eslint-disable-next-line clean-code/ts-types-in-types-file -- import-cycles.test.ts pins this module to no import line, and the published package ships no types file beside it, so the type stays here
export interface MixedCycle {
  ticketSide: string[];
  chain: string[];
}

/**
 * The cycles of `importers` that hold both a row-mode module and a ticket-side module.
 *
 * @param importers every file mapped to the files that import it directly
 * @param sides which module is which
 * @param sides.isRowMode whether a path is a row-mode module
 * @param sides.isTicketSide whether a path is a ticket-side module
 */
export function mixedCycles(importers: ImporterMap, { isRowMode, isTicketSide }: Sides): MixedCycle[] {
  const imports = reverse(importers);
  const cycles: MixedCycle[] = [];
  for (const component of stronglyConnectedComponents(importers)) {
    const cycle = mixedCycleOf(component, imports, { isRowMode, isTicketSide });
    if (cycle !== null) cycles.push(cycle);
  }
  return cycles;
}

/**
 * The mixed cycle `component` is, or null when it holds only one side.
 * @param component the files of one strongly connected component
 * @param imports every file mapped to the files it imports directly
 * @param sides which module is which
 * @param sides.isRowMode whether a path is a row-mode module
 * @param sides.isTicketSide whether a path is a ticket-side module
 */
function mixedCycleOf(component: string[], imports: Graph, { isRowMode, isTicketSide }: Sides): MixedCycle | null {
  const ticketSide = component.filter(isTicketSide).toSorted((a, b) => (a < b ? -1 : Number(a > b)));
  const rowMode = component.filter(isRowMode);
  if (ticketSide.length === 0 || rowMode.length === 0) return null;
  return { ticketSide, chain: shortestRoundTrip(imports, { from: ticketSide, via: new Set(rowMode), within: new Set(component) }) };
}

/**
 * The seams from the ticket side into row mode: every import of a row-mode module by a file a ticket-side module reaches without passing through row mode, itself included. What lies past a seam is row
 * mode's own, so the walk stops there. Sorted by importer, then by what it imports.
 *
 * @param forward every file mapped to the files it imports directly
 * @param sides which module is which
 * @param sides.isRowMode whether a path is a row-mode module
 * @param sides.isTicketSide whether a path is a module the walk starts from
 */
export function rowModeEdges(forward: Graph, sides: Sides): RowModeEdge[] {
  const importersReached = [...reachedShortOfRowMode(forward, sides)];
  const edges = importersReached.flatMap((importer) => (forward.get(importer) ?? []).filter(sides.isRowMode).map((imported) => ({ importer, imported })));
  return edges.toSorted((a, b) => a.importer.localeCompare(b.importer) || a.imported.localeCompare(b.imported));
}

/** The files `isTicketSide` accepts in `forward` and every file they reach by imports that pass through no `isRowMode` module. A `Set` is walked in the order added, members added during the walk included. */
function reachedShortOfRowMode(forward: Graph, { isRowMode, isTicketSide }: Sides): Set<string> {
  const reached = new Set(forward.keys().filter((path) => isTicketSide(path) && !isRowMode(path)));
  const queue = [...reached];
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    const fresh = importsOutsideRowMode(forward, file, isRowMode).filter((next) => !reached.has(next));
    for (const next of fresh) {
      reached.add(next);
      queue.push(next);
    }
  }
  return reached;
}

/**
 * The files `file` imports directly that are not row-mode modules.
 * @param forward every file mapped to the files it imports directly
 * @param file the importer
 * @param rowMode whether a path is a row-mode module
 */
function importsOutsideRowMode(forward: Graph, file: string, rowMode: Sides["isRowMode"]): string[] {
  return (forward.get(file) ?? []).filter((next) => !rowMode(next));
}

/**
 * How `edges` differ from the seams listed as `known`, each written `importer -> imported`: `unlisted` are seams nothing lists, and `cut` are listed seams that are gone, which must leave the list so
 * that it only shrinks.
 *
 * @param edges the seams of the tree, as `rowModeEdges` returns them
 * @param known the listed seams
 */
// eslint-disable-next-line clean-code/ts-types-in-types-file -- import-cycles.test.ts pins this module to no import line, and the published package ships no types file beside it, so the type stays here
export function seamDrift(edges: readonly RowModeEdge[], known: readonly string[]): { unlisted: string[]; cut: string[] } {
  const found = new Set(edges.map(({ importer, imported }) => `${importer} -> ${imported}`));
  const listed = new Set(known);
  return { unlisted: [...found.difference(listed)], cut: known.filter((seam) => !found.has(seam)) };
}

/**
 * The shortest chain of imports from `entry` to a row-mode module it reaches, both included, or null when it reaches none at any depth.
 *
 * @param forward every file mapped to the files it imports directly
 * @param entry the file the chain starts at
 * @param rowMode whether a path is a row-mode module
 */
export function chainToRowMode(forward: Graph, entry: string, rowMode: Sides["isRowMode"]): string[] | null {
  return searchPath(forward, { start: entry, isEnd: rowMode, within: EVERY_FILE }) ?? null;
}

/**
 * The strongly connected components of `importers`, those of one file included. Tarjan's walk with its own stack: the graph is thousands of files deep enough to matter to recursion.
 *
 * @param importers every file mapped to the files that import it directly
 */
export function stronglyConnectedComponents(importers: ImporterMap): string[][] {
  const walk: Walk = { graph: importers, order: new Map(), lowest: new Map(), open: [], isOpen: new Set(), components: [] };
  const nodes = new Set(importers.keys());
  for (const sources of importers.values()) for (const source of sources) nodes.add(source);
  for (const node of nodes) if (!walk.order.has(node)) walkFrom(walk, node);
  return walk.components;
}

// eslint-disable-next-line clean-code/ts-types-in-types-file -- import-cycles.test.ts pins this module to no import line, and the published package ships no types file beside it, so the type stays here
interface Walk {
  graph: Graph;
  order: Map<string, number>;
  lowest: Map<string, number>;
  open: string[];
  isOpen: Set<string>;
  components: string[][];
}

/** A node on the walk's own stack, and how many of its neighbours it has taken. */
// eslint-disable-next-line clean-code/ts-types-in-types-file -- import-cycles.test.ts pins this module to no import line, and the published package ships no types file beside it, so the type stays here
interface Frame {
  node: string;
  next: number;
}

function walkFrom(walk: Walk, root: string): void {
  const frames = [enter(walk, root)];
  while (frames.length > 0) advance(walk, frames);
}

function enter(walk: Walk, node: string): Frame {
  const index = walk.order.size;
  walk.order.set(node, index);
  walk.lowest.set(node, index);
  walk.open.push(node);
  walk.isOpen.add(node);
  return { node, next: 0 };
}

/** Take the next neighbour of the top of `frames` in `walk`, or leave that node when it has none left. */
function advance(walk: Walk, frames: Frame[]): void {
  const frame = frames.at(-1)!;
  const neighbour = walk.graph.get(frame.node)?.[frame.next++];
  if (neighbour === undefined) return leave(walk, frames);
  if (!walk.order.has(neighbour)) frames.push(enter(walk, neighbour));
  else if (walk.isOpen.has(neighbour)) lower(walk, frame.node, walk.order.get(neighbour)!);
}

function leave(walk: Walk, frames: Frame[]): void {
  const { node } = frames.pop()!;
  const parent = frames.at(-1);
  if (parent !== undefined) lower(walk, parent.node, walk.lowest.get(node)!);
  if (walk.lowest.get(node) === walk.order.get(node)) close(walk, node);
}

function lower(walk: Walk, node: string, to: number): void {
  walk.lowest.set(node, Math.min(walk.lowest.get(node)!, to));
}

/** Everything `walk` opened since `root` is the component of `root`. */
function close(walk: Walk, root: string): void {
  const component = walk.open.splice(walk.open.lastIndexOf(root));
  for (const node of component) walk.isOpen.delete(node);
  walk.components.push(component);
}

function reverse(graph: Graph): Graph {
  const reversed = new Map<string, string[]>();
  for (const [target, sources] of graph) {
    for (const source of sources) reversed.set(source, [...(reversed.get(source) ?? []), target]);
  }
  return reversed;
}

// eslint-disable-next-line clean-code/ts-types-in-types-file -- import-cycles.test.ts pins this module to no import line, and the published package ships no types file beside it, so the type stays here
interface RoundTrip {
  from: readonly string[];
  via: ReadonlySet<string>;
  within: ReadonlySet<string>;
}

/** The shortest chain of `imports` that starts at one of `from`, passes through one of `via` and ends where it started, `within` one component, where such a chain always exists. */
function shortestRoundTrip(imports: Graph, { from, via, within }: RoundTrip): string[] {
  const trips = from.map((start) => {
    const out = shortestPath(imports, { start, isEnd: (node) => via.has(node), within });
    const back = shortestPath(imports, { start: out.at(-1)!, isEnd: (node) => node === start, within });
    return [...out, ...back.slice(1)];
  });
  if (trips.length === 0) throw new Error(`no chain of imports starts from ${from.join(", ") || "nothing"}`);
  let shortest = trips[0];
  for (const trip of trips) if (trip.length < shortest.length) shortest = trip;
  return shortest;
}

/** A walk that no component bounds. */
const EVERY_FILE: Pick<ReadonlySet<string>, "has"> = { has: () => true };

// eslint-disable-next-line clean-code/ts-types-in-types-file -- import-cycles.test.ts pins this module to no import line, and the published package ships no types file beside it, so the type stays here
interface Search {
  start: string;
  isEnd: (node: string) => boolean;
  within: Pick<ReadonlySet<string>, "has">;
}

/** The files of `imports` along `search`, from its start to the first end, both included, where such a chain always exists. */
function shortestPath(imports: Graph, search: Search): string[] {
  const found = searchPath(imports, search);
  if (found === undefined) throw new Error(`no chain of imports leads on from ${search.start} inside its cycle`);
  return found;
}

/** The files of `imports` from `start` to the first that `isEnd` accepts, both included, found breadth-first through the files `within` holds, or undefined when no chain leads there. */
function searchPath(imports: Graph, { start, isEnd, within }: Search): string[] | undefined {
  const growth: Growth = { imports, isEnd, within, seen: new Set([start]) };
  let chains = [[start]];
  let found: string[] | undefined;
  while (found === undefined && chains.length > 0) {
    chains = chains.flatMap((chain) => extend(chain, growth));
    found = chains.find((chain) => isEnd(chain.at(-1)!));
  }
  return found;
}

// eslint-disable-next-line clean-code/ts-types-in-types-file -- import-cycles.test.ts pins this module to no import line, and the published package ships no types file beside it, so the type stays here
interface Growth extends Pick<Search, "isEnd" | "within"> {
  imports: Graph;
  seen: Set<string>;
}

/** `chain` taken one import further, to an end or to a file of the component not yet seen, which `growth` then holds as seen. */
function extend(chain: readonly string[], growth: Growth): string[][] {
  const { imports, isEnd, within, seen } = growth;
  const next = (imports.get(chain.at(-1)!) ?? []).filter((file) => isEnd(file) || (within.has(file) && !seen.has(file)));
  for (const file of next) seen.add(file);
  return next.map((file) => [...chain, file]);
}
