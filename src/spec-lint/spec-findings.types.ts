import type { LintDependencies } from "./machine-answers.types.ts";

/** The refusals the row names, one rule each. `unreadable`, `multiple-blocks` and `missing` are the structure the lint needs before it can ask any of them. */
export type Rule = "unreadable" | "multiple-blocks" | "missing" | "file-absent" | "no-assertion" | "run-not-executable" | "run-misses-tests"
  | "vague" | "too-many-files" | "too-many-subsystems" | "empty-out-of-scope";

/** One refusal: the field it names, the rule it breaks, and the words a writer reads. */
export type Finding = { field: string; rule: Rule; message: string };

/** `findings` refuse. `unchecked` is what could not be ASKED (a checkout that is not there): it is reported and never refuses, and it is never folded into `findings`. */
export type LintResult = { findings: Finding[]; unchecked: Finding[] };

/** The findings so far of one lint, with the machine answers it reads. */
export type SpecLintReport = LintResult & { deps: LintDependencies };
