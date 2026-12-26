import type { SourceText } from "../rstest/index.types.ts";

/** What the files to run are chosen from. */
export interface ChooseInput {
  /** The checkout the paths are relative to. */
  root: string;
  /** The paths the change adds or modifies, repo-relative. */
  changed: readonly string[];
  /** Every module of the checkout: `src/`, `plugins/`, `scripts/` and `ui/src/`. */
  sources: readonly SourceText[];
  /** The text of the files that start a module by its path: `package.json`, the workflows and the host units. */
  startedBy: string;
}
