/**
 * The `tests:` field of a `spec` block: a test file, and cases whose `then` names a value a test can compare.
 */
import type { SpecMap, SpecValue } from "./spec-block-parser.types.ts";
import { finding, isBlank, isMap } from "./spec-findings.ts";
import type { SpecLintReport } from "./spec-findings.types.ts";

/** A `then` is an assertion only when it names a VALUE a test can compare: a quoted string, a code span, a number, or null/true/false/empty. */
const CONCRETE_VALUE = /`[^`]+`|"[^"]+"|'[^']+'|\b\d+\b|\b(?:null|undefined|true|false|empty)\b|\[\s*\]|\{\s*\}/i;

export function checkTests(spec: SpecMap, report: SpecLintReport): void {
  const tests = spec.tests;
  if (!isMap(tests)) {
    report.findings.push(finding("tests", "missing", "`tests:` is required: the test file `path:` and the `cases:`"));
    return;
  }
  if (isBlank(tests.path)) report.findings.push(finding("tests.path", "missing", "`tests.path:` is required: the file the worker must make pass"));
  checkCases(tests, report);
}

function checkCases(tests: SpecMap, report: SpecLintReport): void {
  if (isBlank(tests.cases) || !Array.isArray(tests.cases)) {
    report.findings.push(finding("tests.cases", "missing", "`tests.cases:` is required: at least one case with `given`, `when` and a concrete `then`"));
    return;
  }
  for (const [index, entry] of tests.cases.entries()) checkCase(entry, index, report);
}

function checkCase(entry: SpecValue | null, index: number, report: SpecLintReport): void {
  const base = `tests.cases[${index}]`;
  if (!isMap(entry)) {
    report.findings.push(finding(base, "missing", "a case is a mapping with `given:`, `when:` and `then:`"));
    return;
  }
  for (const part of ["given", "when", "then"] as const) {
    if (isBlank(entry[part])) report.findings.push(finding(`${base}.${part}`, "missing", `\`${part}:\` is required and is empty or absent`));
  }
  checkThen(entry.then, base, report);
}

function checkThen(then: SpecValue | null, base: string, report: SpecLintReport): void {
  if (typeof then === "string" && then.trim() !== "" && !CONCRETE_VALUE.test(then)) {
    report.findings.push(finding(`${base}.then`, "no-assertion",
      "names no value, string, count or exit code a test could compare; write the exact assertion (`returns null`, `exit code 1`, a quoted message)"));
  }
}
