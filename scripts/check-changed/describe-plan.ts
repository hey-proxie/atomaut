/**
 * The lines that say what a plan runs and why.
 */

import { lintCacheDirectory, lintCacheKey } from "../lint/lint-cache.ts";
import { describeTypedLint } from "../lint/typed-lint.ts";
import type { Fallback,SelectedTest, TestSelection } from "../rstest/index.types.ts";
import type { CheckPlan } from "./check-plan.types.ts";
import { describeReuse } from "./test-reuse.ts";
import type { ReusePlan } from "./test-reuse.types.ts";

/**
 * The number of changed files, in words that agree with it.
 * @param count the number of changed files
 */
const changedFileCount = (count: number): string => `${count} changed file${count === 1 ? "" : "s"}`;

/** The lines that say what the `plan` for the checkout at `root` runs and why. */
export function describePlan(plan: CheckPlan, root: string): string[] {
  return [
    `check:changed against ${plan.base.slice(0, 10)}: ${changedFileCount(plan.changed.length)}`,
    ...lintLinesOf(plan, root),
    "typecheck: the whole program (tsc --noEmit, incremental in node_modules/.cache/tsc)",
    "changesets: every file in .changeset/ names this package",
    "leaks: no changed file holds a private address or a named SSH key file",
    describeSelection(plan.tests, plan.suite),
    ...(plan.reuse === undefined ? [] : [describeReuse(plan.reuse)]),
    ...testLinesOf(plan),
  ];
}

/** The lines of `plan` for the two lints of the checkout at `root`: the cached one, and the typed one over the changed files. */
function lintLinesOf(plan: CheckPlan, root: string): string[] {
  const typed = describeTypedLint(root, plan.changed);
  if (plan.lint.kind === "fallback") return ["lint: FALLBACK, the whole tree", ...plan.lint.fallbacks.map((fallback) => `  ${fallback.path}: ${fallback.why}`), typed];
  return [`lint: ${changedFileCount(plan.lint.files.length)}, cache ${lintCacheDirectory(".", lintCacheKey(root))}`, typed];
}

function testLinesOf(plan: CheckPlan): string[] {
  if (plan.tests.kind === "fallback") return plan.tests.fallbacks.map((fallback) => `  ${fallback.path}: ${fallback.why}`);
  return [...plan.tests.tests.map((test) => describeTest(test, plan.reuse)), ...plan.tests.unreached.map((path) => `  (no test imports or names ${path})`)];
}

/** The line for one selected `test`: why it was selected, and that it is not run again when `reuse` skips it. */
function describeTest(test: SelectedTest, reuse: ReusePlan | undefined): string {
  return `  ${test.file}: ${test.why}${reuse?.reused.includes(test.file) === true ? " (reused: passed in the last run)" : ""}`;
}

/** The one `tests: N of M: <rule>` line every run prints: how many of the `suite` files run, and the rule that chose the `tests`. */
export function describeSelection(tests: TestSelection, suite: number): string {
  if (tests.kind === "fallback") return describeFallback(tests.fallbacks, suite);
  const count = tests.tests.length;
  if (count === 0) return `tests: 0 of ${suite}: no test imports or names a changed file`;
  const readers = tests.tests.filter((test) => test.readsTree).length;
  const read = readers === 0 ? "" : `, and the tests that read the source tree (${readers})`;
  return `tests: ${count} of ${suite}: the tests that import or name a changed file (${count - readers})${read}`;
}

/** The line for a fallback: all of the `suite`, the first of the `fallbacks` that did it, and how many others. */
function describeFallback(fallbacks: readonly Fallback[], suite: number): string {
  const [first, ...others] = fallbacks;
  const more = others.length === 0 ? "" : ` (+${others.length} more)`;
  return `tests: ${suite} of ${suite}: FALLBACK, ${first.path}: ${first.why}${more}`;
}
