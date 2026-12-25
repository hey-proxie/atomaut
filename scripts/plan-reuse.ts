/**
 * Which of the selected tests a `check:changed` run may skip (HEY-47). The record and what it means are in `test-reuse.ts`; this half puts the paths changed since the record to `selectTests`, which loads
 * TypeScript, so only the planner (`check-plan.ts`) imports it (HEY-389).
 *
 * @module
 */
import type { ImporterMap, SourceText } from "./rstest/import-graph.ts";
import { selectTests, type TestSelection } from "./rstest/select-tests.ts";
import { changedBetween, namedBy, type ReusePlan, type ReuseRecord } from "./test-reuse.ts";

/** What a selection reads of the checkout (`readTree` in `check-plan.ts`). */
export interface ReuseTree { testFiles: readonly string[]; sources: readonly SourceText[]; importers: ImporterMap }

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

/**
 * Which of the tests the `selection` of `inputs` holds this run may skip. Its `record` is what the last finished run left, its `hashes` the content of the tree now, and its `tree` the one the
 * selection was made over. A record of another Node or format, a missing one, `--fresh` and CI reuse nothing; a change since the record that makes the suite fall back reuses nothing either, and says so.
 */
export function planReuse(inputs: ReuseInputs): ReusePlan {
  const { untouched, reason } = untouchedSince(inputs);
  const stale = reason ?? (inputs.fresh ? "--fresh" : null);
  const skippable = new Set(stale === null ? untouched : []);
  const candidates = candidatesOf(inputs.selection, inputs.tree);
  const reused = candidates.filter((file) => skippable.has(file));
  return { reused, run: candidates.filter((file) => !skippable.has(file)), reason: stale, hashes: inputs.hashes, untouched, node: inputs.node, writes: !isCi(inputs.env) };
}

/** The tests of the record of `inputs` that nothing changed since reaches, or why the record cannot be read. */
function untouchedSince(inputs: ReuseInputs): { untouched: string[]; reason: string | null } {
  const { record, tree, hashes } = inputs;
  const refused = refusal(inputs);
  if (refused !== null || record === null) return { untouched: [], reason: refused };
  const delta = changedBetween(record.hashes, hashes);
  const reached = reachedSince(delta, tree);
  if (reached === null) return { untouched: [], reason: `a path that makes the whole suite run changed since the last run (${namedFew(delta)})` };
  return { untouched: record.passed.filter((file) => !reached.has(file)), reason: null };
}

/** The first three of `paths`, and how many more there are. */
const namedFew = (paths: readonly string[]): string => `${paths.slice(0, 3).join(", ")}${paths.length > 3 ? `, and ${paths.length - 3} more` : ""}`;

/** Why `inputs` may not read the record at all, or null when it may. */
function refusal(inputs: ReuseInputs): string | null {
  if (isCi(inputs.env)) return "CI is set: it runs every suite";
  if (inputs.record === null) return "no record of an earlier run in this checkout";
  return inputs.record.node === inputs.node ? null : `the last run used Node ${inputs.record.node}, this one ${inputs.node}`;
}

const isCi = (env: NodeJS.ProcessEnv): boolean => env.CI !== undefined && env.CI !== "" && env.CI !== "false";

/** The files `selection` holds to run: the ones it names, or every test of `tree`'s suite when it fell back. */
const candidatesOf = (selection: TestSelection, tree: ReuseTree): string[] => (selection.kind === "selected" ? namedBy(selection) : [...tree.testFiles]);

/** The tests that `selectTests` finds for the paths in `delta` over `tree`, or null when they would make the whole suite run. */
function reachedSince(delta: readonly string[], tree: ReuseTree): Set<string> | null {
  const selection = selectTests({ changed: delta, testFiles: tree.testFiles, importers: tree.importers, sources: tree.sources });
  return selection.kind === "selected" ? new Set(namedBy(selection)) : null;
}
