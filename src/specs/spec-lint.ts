/**
 * The lint of a row's `spec` block: the flag, the refusal at promotion, and which checks a parsed spec goes through. Each check, the machine's answers and
 * Jev's review are in `../spec-lint/`.
 * This file is a leaf: relative imports only, of types and the leaves in `spec-lint/`. `work-gate.ts` imports it before any `pnpm install` or build, so a package import here would break the gate on a fresh checkout.
 */
import { checkFilesExist, checkSize, listedFiles } from "../spec-lint/listed-files.ts";
import type { LintDependencies } from "../spec-lint/machine-answers.types.ts";
import { checkRun } from "../spec-lint/run-command.ts";
import { parseSpec } from "../spec-lint/spec-block-parser.ts";
import type { SpecMap, SpecValue } from "../spec-lint/spec-block-parser.types.ts";
import { finding, isBlank, isMap } from "../spec-lint/spec-findings.ts";
import type { LintResult, SpecLintReport } from "../spec-lint/spec-findings.types.ts";
import { checkTests } from "../spec-lint/test-cases.ts";
import { checkVague } from "../spec-lint/vague-text.ts";
import type { RowLintResult, SpecLintRefusalOptions } from "./spec-lint.types.ts";

/**
 * The flag in `.agent-org/project.json`, OFF when it is absent. The caller asks the flag, and nothing in this file reads it.
 */
export const SPEC_LINT_FLAG = "rows.specLint";

/**
 * `rows.specLint` of a project declaration's TEXT: on only when exactly `true`, so absent, unreadable and mistyped are all OFF. OFF is the flag's own meaning of
 * "I could not tell", because a lint that refuses promotions on a declaration it could not read would stop the board for a typo.
 *
 * @param declarationText the text of the project declaration
 */
export function isSpecLintFlagOn(declarationText: string): boolean {
  try {
    return JSON.parse(declarationText)?.rows?.specLint === true;
  } catch {
    return false;
  }
}

const SPEC_FENCE = /^```spec[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/gm;

/**
 * THE REFUSAL AT PROMOTION, in the wording `row-file`'s `promoteRefusalReason` uses, or `null` when the spec is clean (or the row has no block and `requireBlock` is not set).
 * `requireBlock` is the caller's: a decomposition, investigation or fleet row has no spec block and is exempt by saying nothing, so only a caller that KNOWS the row is a build row may ask for one.
 *
 * @param body the row's body text, or null
 * @param issueNumber the row's number
 * @param options the lint's three machine answers, and the caller's choices
 * @param options.deps the lint's three machine answers
 * @param options.requireBlock whether a row with no `spec` block is refused
 */
export function specLintRefusalReason(body: string | null, issueNumber: number, options: SpecLintRefusalOptions): string | null {
  const { deps, requireBlock = false } = options;
  const result = lintRowBody(body ?? "", deps);
  if (result.status === "none") {
    return requireBlock ? `row-file: REFUSING to promote -- #${issueNumber} is a build row and carries no fenced \`spec\` block. Nothing was changed.` : null;
  }
  if (result.findings.length === 0) return null;
  const lines = result.findings.map((one) => `  - ${one.field} (${one.rule}): ${one.message}`);
  const unchecked = result.unchecked.length === 0 ? [] : ["  Could not be checked, which is not a refusal:", ...result.unchecked.map((one) => `  - ${one.field}: ${one.message}`)];
  return [`row-file: REFUSING to promote -- #${issueNumber}'s \`spec\` block fails the spec lint (${SPEC_LINT_FLAG}), ${result.findings.length} finding(s):`, ...lines, ...unchecked,
    `  Asked of #${issueNumber}'s EXISTING body at promotion time. Nothing was changed.`].join("\n");
}

/**
 * The lint of a row's BODY. `none` is a row with no `spec` block: the caller decides whether that row is a build row, because the body cannot say.
 *
 * @param body the row's body text
 * @param dependencies the lint's three machine answers
 */
export function lintRowBody(body: string, dependencies: LintDependencies): RowLintResult {
  const blocks = specBlocksOf(body);
  if (blocks.length === 0) return { status: "none" };
  if (blocks.length > 1) {
    return { status: "linted", findings: [finding("spec", "multiple-blocks", `${blocks.length} \`spec\` blocks; a row carries ONE`)], unchecked: [] };
  }
  const parsed = parseSpec(blocks[0]);
  if (!parsed.ok) return { status: "linted", findings: [finding("spec", "unreadable", `line ${parsed.line}: ${parsed.reason}`)], unchecked: [] };
  return { status: "linted", ...lintSpec(parsed.value, dependencies) };
}

/**
 * The bodies of every fenced `spec` block in a row's body, in order. A row that carries more than one is refused by {@link lintRowBody}.
 *
 * @param body the row's body text
 */
export function specBlocksOf(body: string): string[] {
  return body.matchAll(SPEC_FENCE).map((match) => match[1]).toArray();
}

/**
 * Lint ONE parsed spec. Pure over `dependencies`: the same spec and the same answers are the same findings. Sections being present is not enough: it refuses a spec whose content is vague, and names the field, because a refusal that names no field cannot be acted on.
 *
 * @param spec the parsed block
 * @param dependencies the lint's three machine answers
 */
export function lintSpec(spec: SpecValue | null, dependencies: LintDependencies): LintResult {
  const report: SpecLintReport = { findings: [], unchecked: [], deps: dependencies };
  if (!isMap(spec)) {
    report.findings.push(finding("spec", "unreadable", "the block is not a mapping of fields (`files:`, `tests:`, `run:`, `out_of_scope:`)"));
    return { findings: report.findings, unchecked: report.unchecked };
  }
  checkEveryField(spec, report);
  return { findings: report.findings, unchecked: report.unchecked };
}

function checkEveryField(spec: SpecMap, report: SpecLintReport): void {
  const listed = listedFiles(spec, report);
  checkFilesExist(listed, report);
  checkSize(listed, report);
  checkTests(spec, report);
  checkRun(spec, report);
  checkScope(spec, report);
  checkVague(spec, report);
}

function checkScope(spec: SpecMap, report: SpecLintReport): void {
  if (isBlank(spec.out_of_scope)) {
    report.findings.push(finding("out_of_scope", "empty-out-of-scope", "`out_of_scope:` is empty; say what this row does NOT do, because a small model does everything it is not told to leave"));
  }
}
