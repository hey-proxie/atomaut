import type { ImporterMap, SourceText } from "../rstest/index.types.ts";

/** What the files to run are chosen from. */
export interface ChooseInput {
  /** The checkout the paths are relative to. */
  root: string;
  /** The paths the change touches, repo-relative; a deleted one chooses nothing. */
  changed: readonly string[];
  /** Every module of the checkout: `src/`, `plugins/`, `scripts/` and `ui/src/`. */
  sources: readonly SourceText[];
  /** The text of the files that start a module by its path: `package.json`, the workflows and the host units. */
  startedBy: string;
}

/** What tells whether the product loads a file. */
export interface Loaded {
  product: ReadonlySet<string>;
  importers: ImporterMap;
}
