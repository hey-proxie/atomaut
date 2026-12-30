import type { LintDependencies } from "../spec-lint/machine-answers.types.ts";
import type { LintResult } from "../spec-lint/spec-findings.types.ts";

/** The options of the refusal at promotion: the machine answers, and whether a row with no `spec` block is refused. */
export type SpecLintRefusalOptions = { deps: LintDependencies; requireBlock?: boolean };

/** The lint of a row's body: `none` when the row has no `spec` block, else the lint's result. */
export type RowLintResult = { status: "none" } | ({ status: "linted" } & LintResult);

/** A lint result read for the field each of its findings names. */
export type FieldFindings = { findings: { field: string }[] };

/** A lint result read for the rule each of its findings breaks. */
export type RuleFindings = { findings: { rule: string }[] };
