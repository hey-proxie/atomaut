import type { ImporterMap, SourceText } from "../rstest/index.types.ts";

/** What the files of a group are chosen from. */
export interface ChooseInput {
  /** The paths the change touches, repo-relative, a deleted one included. */
  changed: readonly string[];
  sources: readonly SourceText[];
  importers: ImporterMap;
}

/** Whether a host test file is one to run. */
export type IsChosen = (file: string) => boolean;
