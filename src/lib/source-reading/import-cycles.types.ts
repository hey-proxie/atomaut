/** The types of import-cycles.ts. */

/** Each file mapped to what it imports, or to what imports it. */
export type Graph = ReadonlyMap<string, readonly string[]>;

/** Every file mapped to the files that import it directly: `ImporterMap` of `scripts/rstest/import-graph.ts`. */
export type ImporterMap = Graph;

/** The two kinds of module that may not share a cycle. */
export interface Sides {
  isRowMode: (path: string) => boolean;
  isTicketSide: (path: string) => boolean;
}

/** One import of a row-mode module by a file the ticket side reaches. */
export interface RowModeEdge {
  importer: string;
  imported: string;
}

/** A cycle that holds both sides: its ticket-side members, and one chain of imports from one of them through row mode and back to it. */
export interface MixedCycle {
  ticketSide: string[];
  chain: string[];
}

/** A node on the walk's own stack, and how many of its neighbours it has taken. */
export interface Frame {
  node: string;
  next: number;
}

export interface Walk {
  graph: Graph;
  order: Map<string, number>;
  lowest: Map<string, number>;
  open: string[];
  isOpen: Set<string>;
  components: string[][];
}

/** A chain of imports: its files in order, and the last of them. */
export interface Chain {
  files: string[];
  last: string;
}

export interface RoundTrip {
  from: readonly string[];
  via: ReadonlySet<string>;
  within: ReadonlySet<string>;
}

export interface Search {
  start: string;
  isEnd: (node: string) => boolean;
  within: Pick<ReadonlySet<string>, "has">;
}

export interface Growth extends Pick<Search, "isEnd" | "within"> {
  imports: Graph;
  seen: Set<string>;
}

/** How the seams of a tree differ from a list of them: the seams nothing lists, and the listed ones that are gone. */
export interface SeamDrift {
  unlisted: string[];
  cut: string[];
}
