export type TarjanState = {
  next: ReadonlyMap<string, readonly string[]>;
  index: Map<string, number>;
  low: Map<string, number>;
  open: string[];
  onOpen: Set<string>;
  found: string[][];
};

/**
 * Tickets that wait on each other: their keys sorted (`keys`), one loop through them that starts at the smallest key (`loop`, such as `A11-229 → A11-231 → A11-229`), every edge between them (`edges`), and an `id`, the
 * keys joined by commas. The id leaves the kinds out, so a cycle the board breaks in part is still the same cycle.
 */
export type WaitCycle = Readonly<{ id: string; keys: readonly string[]; loop: readonly string[]; edges: readonly WaitEdge[] }>;

/** `from` cannot go on until `to` does, for the reason `kind` says. */
export type WaitEdge = Readonly<{ from: string; to: string; kind: WaitEdgeKind }>;

/** Why one ticket cannot go on until another does. */
export type WaitEdgeKind = "blocked-by" | "files" | "waits-on";

/** Adds one wait edge from a ticket to another, of a kind. */
export type EdgeAdder = (from: string, to: string, kind: WaitEdgeKind) => void;
