/**
 * `scripts/lint-report.ts` reads `eslint-suppressions.json` and aggregates the lint debt. This holds that aggregation to its arithmetic over a synthetic
 * suppression tree, and its CLI to its option cases and its refusals, so a break in `buildReport`, the ordering, `--json`, `--top` or the usage path fails
 * here instead of passing against the repository's real suppressions file. It reads and writes temporary directories only.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { buildReport, main, parseOptions, type Suppressions } from "../../../scripts/lint/lint-report-program.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import type { CaptureBody, CapturedErrors, CapturedOutput } from "./lint-report.test.types.ts";

/** A synthetic suppression tree: `rule/x` spans two files and `rule/y` and `rule/z` one each -- nineteen instances across three files and three rules. */
const DATA: Suppressions = {
  "src/a.ts": { "rule/x": { count: 10 }, "rule/y": { count: 5 } },
  "src/b.ts": { "rule/x": { count: 3 } },
  "src/c.ts": { "rule/z": { count: 1 } },
};

/** A checkout `root` holding `DATA` as its `eslint-suppressions.json`, for `main` to read. */
function rootWithData(): string {
  const root = temporaryDirectory("lint-report-root-");
  writeFileSync(join(root, "eslint-suppressions.json"), JSON.stringify(DATA));
  return root;
}

/** The `body` run with `console.log` captured, and `console.log` restored even when the `body` throws. */
function captureOut<T>(body: CaptureBody<T>): CapturedOutput<T> {
  const out: string[] = [];
  const real = console.log;
  try {
    console.log = (...arguments_: unknown[]) => { out.push(arguments_.map(String).join(" ")); };
    return { value: body(), out };
  } finally {
    console.log = real;
  }
}

/** The `body` run with `console.error` captured, and `console.error` restored even when the `body` throws. */
function captureErrors<T>(body: CaptureBody<T>): CapturedErrors<T> {
  const errors: string[] = [];
  const real = console.error;
  try {
    console.error = (...arguments_: unknown[]) => { errors.push(arguments_.map(String).join(" ")); };
    return { value: body(), errors };
  } finally {
    console.error = real;
  }
}

test("buildReport totals the instances, counts the files and rules, and orders the rules most-first", () => {
  const report = buildReport(DATA, 15);
  assert.equal(report.totalInstances, 19);
  assert.equal(report.files, 3);
  assert.equal(report.rules, 3);
  assert.deepEqual(report.byRule, [
    { rule: "rule/x", instances: 13, files: 2, share: 13 / 19 },
    { rule: "rule/y", instances: 5, files: 1, share: 5 / 19 },
    { rule: "rule/z", instances: 1, files: 1, share: 1 / 19 },
  ]);
});

test("the top files are the ones holding the most instances, most-first, and the top bounds the list", () => {
  assert.deepEqual(buildReport(DATA, 2).topFiles, [
    { file: "src/a.ts", instances: 15 },
    { file: "src/b.ts", instances: 3 },
  ]);
  assert.deepEqual(buildReport(DATA, 0).topFiles, []);
  assert.equal(buildReport(DATA, 99).topFiles.length, 3);
});

test("an empty tree is zero everywhere, and a rule with no count still counts the file that reports it", () => {
  assert.deepEqual(buildReport({}, 15), { totalInstances: 0, files: 0, rules: 0, byRule: [], topFiles: [] });
  const noCount = buildReport({ "src/a.ts": { "rule/x": {} } }, 15);
  assert.equal(noCount.totalInstances, 0);
  assert.equal(noCount.byRule[0].files, 1);
  assert.equal(noCount.byRule[0].share, 0);
});

testEach("the options are --json and --top, with the defaults and the refusals", [
  { name: "no flags take the defaults", argv: [], expected: { json: false, top: 15 } },
  { name: "--json alone", argv: ["--json"], expected: { json: true, top: 15 } },
  { name: "--top alone", argv: ["--top", "3"], expected: { json: false, top: 3 } },
  { name: "--top 0", argv: ["--top", "0"], expected: { json: false, top: 0 } },
  { name: "both flags", argv: ["--json", "--top", "2"], expected: { json: true, top: 2 } },
  { name: "an unknown flag", argv: ["--bogus"], expected: null },
  { name: "--top with no value", argv: ["--top"], expected: null },
  { name: "--top that is not a number", argv: ["--top", "many"], expected: null },
  { name: "--top that is not whole", argv: ["--top", "2.5"], expected: null },
  { name: "--top that is negative", argv: ["--top", "-1"], expected: null },
], ({ argv, expected }) => {
  assert.deepEqual(parseOptions(argv), expected);
});

test("main prints the text report, and --json prints the same aggregation as JSON", () => {
  const root = rootWithData();
  const text = captureOut(() => main([], root));
  assert.equal(text.value, 0);
  assert.match(text.out.join("\n"), /holds 19 suppressed instances across 3 files and 3 rules/);
  const json = captureOut(() => main(["--json"], root));
  assert.equal(json.value, 0);
  assert.deepEqual(JSON.parse(json.out.join("\n")), buildReport(DATA, 15));
});

test("--top 0 lists no files, and the text report still names the rules", () => {
  const root = rootWithData();
  const { value, out } = captureOut(() => main(["--top", "0"], root));
  assert.equal(value, 0);
  assert.doesNotMatch(out.join("\n"), /files holding the most/);
  assert.match(out.join("\n"), /By rule/);
});

test("main refuses an argument it does not take with exit 2 and a usage line", () => {
  const root = rootWithData();
  const bogus = captureErrors(() => main(["--bogus"], root));
  assert.equal(bogus.value, 2);
  assert.match(bogus.errors.join("\n"), /usage: node scripts\/lint-report\.ts/);
  assert.equal(captureErrors(() => main(["--top", "many"], root)).value, 2);
});
