import type { ImporterMap, SourceText } from "./rstest/import-graph.ts";
import type { TestSelection } from "./rstest/select-tests.ts";
import type { ReuseRecord } from "./test-reuse.types.ts";

/** What a selection reads of the checkout (`readTree` in `check-plan.ts`). */
export interface ReuseTree {
  testFiles: readonly string[];
  sources: readonly SourceText[];
  importers: ImporterMap;
}

/** What `planReuse` needs: the selection and the tree it was made over, the last record, the tree's hashes now, and the run's switches. */
export interface ReuseInputs {
  selection: TestSelection;
  tree: ReuseTree;
  record: ReuseRecord | null;
  hashes: Record<string, string>;
  fresh: boolean;
  env: NodeJS.ProcessEnv;
  node: string;
}

/** The tests of a record that nothing changed since reaches, and why the record cannot be read when it cannot. */
export type UntouchedSince = { untouched: string[]; reason: string | null };
