import type { Question } from "../decisions/decision-provider.types.ts";
import type { SPEC_REVIEW_LABEL, SPEC_REVIEW_WAKE } from "./spec-lint.ts";

/** The refusals the row names, one rule each. `unreadable`, `multiple-blocks` and `missing` are the structure the lint needs before it can ask any of them. */
export type Rule = "unreadable" | "multiple-blocks" | "missing" | "file-absent" | "no-assertion" | "run-not-executable" | "run-misses-tests"
  | "vague" | "too-many-files" | "too-many-subsystems" | "empty-out-of-scope";

/** One refusal: the field it names, the rule it breaks, and the words a writer reads. */
export type Finding = { field: string; rule: Rule; message: string };

/** `findings` refuse. `unchecked` is what could not be ASKED (a checkout that is not there): it is reported and never refuses, and it is never folded into `findings`. */
export type LintResult = { findings: Finding[]; unchecked: Finding[] };

/** The three facts the lint asks the machine. `null` is "could not tell" in each, and is never read as `false`. */
export type LintDependencies = {
  /** `path` may carry a Region-style `repo:` prefix. */
  fileExists: (path: string) => boolean | null;
  onPath: (executable: string) => boolean | null;
  /** Does `command` PARSE as shell, without running it. */
  shellParses: (command: string) => boolean | null;
};

/** A vague phrase the row must not use, with the pattern that finds it. */
export type VaguePhrase = { name: string; pattern: RegExp };

/** A file the spec lists: the field that names it, its path, and whether it is marked `new: true`. */
export type ListedFile = { field: string; path: string; isNew: boolean };

/** The findings so far of one lint, with the machine answers it reads. */
export type SpecLintReport = LintResult & { deps: LintDependencies };

/** The options of the refusal at promotion: the machine answers, and whether a row with no `spec` block is refused. */
export type SpecLintRefusalOptions = { deps: LintDependencies; requireBlock?: boolean };

/** The lint of a row's body: `none` when the row has no `spec` block, else the lint's result. */
export type RowLintResult = { status: "none" } | ({ status: "linted" } & LintResult);

/** The score question the review asks the provider about a spec. */
export type ScoreQuestion = Extract<Question, { type: "score" }>;

/** The provider's answer to the score question: its value, and whether that value is the fallback rather than a reading. */
export type ScoreAnswer = { value: string | number; fellBack: boolean };

/** Asks the provider the score question about a spec's text, and answers with its score or null when it was not asked. */
export type ScoreAsker = (question: ScoreQuestion, specText: string) => Promise<ScoreAnswer | null>;

/** What the review says of a spec: no warning with its reason, or a warning with the label, the wake and the score. */
export type ReviewVerdict = { warn: false; reason: string } | { warn: true; reason: string; label: typeof SPEC_REVIEW_LABEL; wake: typeof SPEC_REVIEW_WAKE; score: number };

/** A lint result read for the field each of its findings names. */
export type FieldFindings = { findings: { field: string }[] };

/** A lint result read for the rule each of its findings breaks. */
export type RuleFindings = { findings: { rule: string }[] };
