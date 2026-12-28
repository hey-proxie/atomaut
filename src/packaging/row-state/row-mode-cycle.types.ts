import type { SourceText } from "../../../scripts/rstest/import-graph.ts";
import type { ImporterMap } from "../../lib/source-reading/import-cycles.types.ts";

/** One graph both ways round: `importers` maps each file to what imports it, `forward` to what it imports. */
export interface Graphs {
  importers: ImporterMap;
  forward: ReadonlyMap<string, string[]>;
}

/** The two graphs of the repository, with the source text each was read from. */
export type SourcedGraphs = Graphs & { sources: SourceText[] };
