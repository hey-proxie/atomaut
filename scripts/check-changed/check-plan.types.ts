import type { ImporterMap, LintScope, SourceText, TestSelection } from "../rstest/index.types.ts";
import type { PlanGit } from "./plan-git.types.ts";
import type { ReusePlan } from "./test-reuse.types.ts";

/** Everything one run decided before it ran anything. */
export interface CheckPlan {
  base: string;
  changed: string[];
  lint: LintScope;
  tests: TestSelection;
  suite: number;
  reuse?: ReusePlan;
}

/** What a selection reads of the checkout: the files on disk, the suite among them, and the import graph. */
export interface Tree {
  root: string;
  git: PlanGit;
  newTexts?: ReadonlyMap<string, string | null>;
  present: string[];
  testFiles: string[];
  sources: SourceText[];
  importers: ImporterMap;
}

/** What a plan with reuse is made with: whether the run is `fresh`, and what answers for git and the environment. */
export type PlanWithReuseOptions = { fresh: boolean; git?: PlanGit; env?: NodeJS.ProcessEnv };

/** Where the merge base is looked for: the branch it is taken with when one is named, the head it is taken from, and what answers for git. */
export type MergeBaseOptions = { base?: string; head?: string; git?: PlanGit };
