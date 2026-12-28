/**
 * The lint checks content, not the presence of sections, because Haiku's runs failed on missing detail more often than Sonnet's.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { testEach } from "../lib/test-each.ts";
import type { SpecValue } from "../spec-lint/spec-block-parser.types.ts";
import {
  bashParses, executablesOf,   isExecutableOnPath, isSpecLintFlagOn,
lintRowBody, lintSpec, machineDependencies,
  MAX_FILES, parseSpec, reviewSpec, SPEC_LINT_FLAG, SPEC_REVIEW_LABEL, SPEC_REVIEW_THRESHOLD, SPEC_REVIEW_WAKE,
specBlocksOf,   specLintRefusalReason, specReviewQuestion, specReviewVerdict, subsystemOf,
} from "./spec-lint.ts";
import type { FieldFindings, LintDependencies, RuleFindings } from "./spec-lint.types.ts";

const GOOD = [
  "files:",
  "  - atomaut:src/specs/spec-lint.ts",
  "  - path: atomaut:src/specs/spec-lint.test.ts",
  "    new: true",
  "tests:",
  "  path: atomaut:src/specs/spec-lint.test.ts",
  "  new: true",
  "  cases:",
  "    - given: \"a spec whose case says `then: it works`\"",
  "      when: the lint runs",
  "      then: it returns a finding with rule `no-assertion` on `tests.cases[0].then`",
  "run: bash -c 'cd ~/repos/agent-org && npx rstest run src/specs/spec-lint.test.ts'",
  "out_of_scope:",
  "  - wiring the lint into row-file",
].join("\n");

const PRESENT = new Set(["atomaut:src/specs/spec-lint.ts", "atomaut:src/row-file.ts", "src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts", "src/e.ts", "src/f.ts", "src/g.ts"]);
const EXECUTABLES = new Set(["bash", "npx", "node", "pnpm"]);
const dependencies = (over: Partial<LintDependencies> = {}): LintDependencies => ({
  fileExists: (path) => PRESENT.has(path),
  onPath: (name) => EXECUTABLES.has(name),
  shellParses: () => true,
  ...over,
});

/**
 * Writes a spec's cases as their fields' names and values, in order: an object with a field called `then` reads as a promise.
 * @param field the name of the field being written
 * @param value the field's value
 */
const casesAsPairs = (field: string, value: unknown): unknown => (field === "cases" ? (value as object[]).map((each) => Object.entries(each)) : value);

const parsed = (text: string): SpecValue => {
  const result = parseSpec(text);
  if (!result.ok) throw new Error(`fixture does not parse, line ${result.line}: ${result.reason}`);
  return result.value;
};
/**
 * The GOOD spec with `from` replaced by `to`: one fault per fixture, so a finding is attributable.
 * @param from the text of the GOOD spec to replace
 * @param to the text put in its place
 * @param over the lint's dependencies to override
 */
const lintWith = (from: string, to: string, over: Partial<LintDependencies> = {}) => {
  assert.ok(GOOD.includes(from), `fixture drift: ${from}`);
  return lintSpec(parsed(GOOD.replace(from, () => to)), dependencies(over));
};
const fieldsOf = (result: FieldFindings): string[] => result.findings.map((one) => one.field);
const rulesOf = (result: RuleFindings): string[] => result.findings.map((one) => one.rule);

test("the good spec is clean, and nothing in it was left unchecked (positive control for every refusal below)", () => {
  assert.deepEqual(lintSpec(parsed(GOOD), dependencies()), { findings: [], unchecked: [] });
});

test("the reader reads mappings, lists, `- key:` items, quoted values, booleans, flow lists and comments", () => {
  const value = parsed([
    "# a comment line",
    "files: [src/a.ts, \"src/b, c.ts\"]",
    "tests:",
    "  path: src/a.test.ts",
    "  cases:",
    "  - given: 'it''s one'",
    String.raw`    when: "two\tthree"`,
    "    then: `x` is returned   # trailing comment",
    "  - given: a",
    "    when: b",
    "    then: null",
    "empty:",
    "flag: true",
    "off: false",
  ].join("\n").replace("then: `x` is returned", "then: \"`x` is returned\""));
  assert.deepEqual(JSON.parse(JSON.stringify(value, casesAsPairs)), {
    files: ["src/a.ts", "src/b, c.ts"],
    tests: { path: "src/a.test.ts", cases: [
      [["given", "it's one"], ["when", "two\tthree"], ["then", "`x` is returned"]],
      [["given", "a"], ["when", "b"], ["then", null]],
    ] },
    empty: null, flag: true, off: false,
  });
});

test("a Region-style `repo:path` value is a scalar, not a `key: value` pair", () => {
  assert.deepEqual(structuredClone(parsed("files:\n  - atomaut:src/x.ts\n  - path: atomaut:src/y.ts\n    new: true")),
    { files: ["atomaut:src/x.ts", { path: "atomaut:src/y.ts", new: true }] });
});

test("the reader REFUSES what it cannot read, naming the line, and never guesses", () => {
  const refused = (text: string) => {
    const result = parseSpec(text);
    assert.equal(result.ok, false, text);
    return result.ok ? { line: 0, reason: "" } : result;
  };
  assert.equal(refused("run: |\n  npx rstest").line, 1, "a block scalar");
  assert.match(refused("files:\n\t- a").reason, /tab/);
  assert.equal(refused("a: 1\na: 2").line, 2, "a duplicate key");
  assert.match(refused("then: returns: x").reason, /quote it/, "a plain value holding `: `");
  assert.match(refused("then: `x` is returned").reason, /reserves/, "a backtick start, which YAML reserves");
  assert.match(refused("a: \"never closed").reason, /not closed/);
  assert.match(refused("a: &anchor x").reason, /reserves/);
  assert.match(refused("a: {b: 1}").reason, /reserves/, "a flow mapping");
  assert.equal(refused("").reason, "the block is empty");
  assert.match(refused("a: 1\n    b: 2").reason, /indentation/);
});

test("`spec` blocks are found by their fence, and only a fence named exactly `spec`", () => {
  const body = `## What\n\n\`\`\`spec\nfiles:\n  - a\n\`\`\`\n\n\`\`\`yaml\nfiles: []\n\`\`\`\n\n\`\`\`spec\nrun: x\n\`\`\`\n`;
  assert.deepEqual(specBlocksOf(body), ["files:\n  - a\n", "run: x\n"]);
});

const files = (n: number) => ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts", "src/e.ts", "src/f.ts", "src/g.ts"].slice(0, n).map((f) => `  - ${f}`).join("\n");

test("a listed file that does not exist and is not `new: true` is refused, naming its entry", () => {
  const result = lintWith("atomaut:src/specs/spec-lint.ts", "atomaut:src/ghost.ts");
  assert.deepEqual(fieldsOf(result), ["files[0]"]);
  assert.deepEqual(rulesOf(result), ["file-absent"]);
  assert.match(result.findings[0].message, /ghost\.ts/);
});

test("the same absent file marked `new: true` is clean (the twin), and an unreadable checkout is UNCHECKED, never a refusal", () => {
  assert.deepEqual(lintWith("  - atomaut:src/specs/spec-lint.ts", "  - path: atomaut:src/ghost.ts\n    new: true").findings, []);
  const unknown = lintWith("atomaut:src/specs/spec-lint.ts", "atomaut:src/ghost.ts", { fileExists: () => null });
  assert.deepEqual(unknown.findings, []);
  assert.deepEqual(unknown.unchecked.map((one) => one.field), ["files[0]"]);
});

test("an existing test path is not required to be `new`, and an absent one that is not new is refused as `tests.path`", () => {
  const result = lintWith("  path: atomaut:src/specs/spec-lint.test.ts\n  new: true", "  path: atomaut:src/no-such.test.ts");
  assert.deepEqual(fieldsOf(result).filter((field) => field === "tests.path"), ["tests.path"]);
});

test("a test case without a concrete assertion is refused, naming the case and the part", () => {
  const vague = lintWith("then: it returns a finding with rule `no-assertion` on `tests.cases[0].then`", "then: it works correctly");
  assert.deepEqual(fieldsOf(vague), ["tests.cases[0].then"]);
  assert.deepEqual(rulesOf(vague), ["no-assertion"]);
  for (const concrete of ["returns null", "exit code 1", "prints \"refused\"", "the count is 7", "the list is empty", "the flag is true"]) {
    assert.deepEqual(lintWith("then: it returns a finding with rule `no-assertion` on `tests.cases[0].then`", `then: ${concrete}`).findings, [], concrete);
  }
});

test("a case missing `given`, `when` or `then`, or a spec with no cases, names that part", () => {
  assert.deepEqual(fieldsOf(lintWith("      when: the lint runs\n", "")), ["tests.cases[0].when"]);
  assert.deepEqual(fieldsOf(lintWith("      then: it returns a finding with rule `no-assertion` on `tests.cases[0].then`", "      then: \"\"")), ["tests.cases[0].then"]);
  assert.deepEqual(fieldsOf(lintWith("  cases:\n    - given: \"a spec whose case says `then: it works`\"\n      when: the lint runs\n      then: it returns a finding with rule `no-assertion` on `tests.cases[0].then`", "  cases: []")),
    ["tests.cases"]);
});

test("a `run:` that does not parse, whose program is not on PATH, or that never names the tests is refused, each on `run`", () => {
  const unparsed = lintWith("run: bash -c", "run: bash -c", { shellParses: () => false });
  assert.deepEqual([fieldsOf(unparsed), rulesOf(unparsed)], [["run"], ["run-not-executable"]]);
  const missingProgram = lintWith("npx rstest", "pnpx rstest");
  assert.deepEqual([fieldsOf(missingProgram), rulesOf(missingProgram)], [["run"], ["run-not-executable"]]);
  assert.match(missingProgram.findings[0].message, /pnpx/, "names the program found missing INSIDE `bash -c '...'`");
  const misses = lintWith("npx rstest run src/specs/spec-lint.test.ts", "npx rstest run src/other.test.ts");
  assert.deepEqual([fieldsOf(misses), rulesOf(misses)], [["run"], ["run-misses-tests"]]);
  const unknown = lintWith("run: bash -c", "run: bash -c", { shellParses: () => null, onPath: () => null });
  assert.deepEqual(unknown.findings, [], "could-not-tell is not a refusal");
  assert.ok(unknown.unchecked.length >= 2);
});

test("`run:` is ONE command: a second line is refused", () => {
  const spec = "files:\n  - src/a.ts\ntests:\n  path: src/a.test.ts\n  new: true\n  cases:\n    - given: g\n      when: w\n      then: returns 1\nrun: \"npx rstest src/a.test.ts\\nnpx rstest src/a.test.ts\"\nout_of_scope:\n  - x";
  const result = lintSpec(parsed(spec), dependencies());
  assert.deepEqual(rulesOf(result), ["run-not-executable"]);
});

test("the executables of a command line: segments, `VAR=` prefixes, builtins skipped, and the inside of `bash -c`", () => {
  assert.deepEqual(executablesOf("cd ~/x && A=1 B=2 npx rstest run f.ts | tee out.txt"), ["npx", "tee"]);
  assert.deepEqual(executablesOf("bash -c 'cd ~/x && pnpm test; node -e \"1\"'"), ["bash", "pnpm", "node"]);
  assert.deepEqual(executablesOf("echo 'a && b' && node x.js"), ["node"], "an operator inside a quote does not split");
});

test("TBD, etc., as appropriate and handle edge cases are refused WITHOUT a list, naming the field that says them", () => {
  for (const [text, phrase] of [["TBD", "TBD"], ["the callers, etc.", "etc."], ["escape as appropriate", "as appropriate"], ["handle edge cases", "handle edge cases"]] as const) {
    assertVagueRefused(text, phrase);
  }
  const inCase = lintWith("when: the lint runs", "when: the lint runs, etc.");
  assert.deepEqual(fieldsOf(inCase), ["tests.cases[0].when"], "the path names the case and the part");
});

function assertVagueRefused(text: string, phrase: string) {
  const result = lintWith("  - wiring the lint into row-file", `  - ${text}`);
  assert.deepEqual(fieldsOf(result), ["out_of_scope[0]"], text);
  assert.deepEqual(rulesOf(result), ["vague"], text);
  assert.ok(result.findings[0].message.includes(phrase), text);
}

test("`handle edge cases` WITH its list is clean (the twin), and `errors:`/`examples:` are verbatim and are not scanned", () => {
  assert.deepEqual(lintWith("  - wiring the lint into row-file", "  - \"handle edge cases: an empty list, a duplicate key, a tab\"").findings, []);
  assert.deepEqual(lintSpec(parsed(`${GOOD}\nerrors: "bash: etc. TBD as appropriate"\nexamples:\n  - "etc."`), dependencies()).findings, []);
});

const spec = (n: number) => `files:\n${files(n)}\ntests:\n  path: src/a.ts\n  cases:\n    - given: g\n      when: w\n      then: returns 1\nrun: npx rstest src/a.ts\nout_of_scope:\n  - x`;

test("more than six files is refused, six is clean (the twin), and the finding names `files`", () => {
  assert.equal(MAX_FILES, 6);
  const six = lintSpec(parsed(spec(MAX_FILES)), dependencies());
  assert.deepEqual(six.findings, []);
  const seven = lintSpec(parsed(spec(MAX_FILES + 1)), dependencies());
  assert.deepEqual([fieldsOf(seven), rulesOf(seven)], [["files"], ["too-many-files"]]);
  assert.match(seven.findings[0].message, /7 files/);
});

test("more than one subsystem is refused: a repository boundary, or two top directories; a test beside its source is one", () => {
  assert.equal(subsystemOf("src/x.ts"), "src");
  assert.equal(subsystemOf("atomaut:src/packaging/x.test.ts"), "atomaut:src");
  assert.equal(subsystemOf(".agent-org/roles/product-manager.md"), ".agent-org");
  assert.equal(subsystemOf("packages/lab/src/x.ts"), "packages/lab");
  assert.equal(subsystemOf("README.md"), ".");
  const split = lintWith("  - atomaut:src/specs/spec-lint.ts", "  - atomaut:src/specs/spec-lint.ts\n  - .agent-org/roles/product-manager.md",
    { fileExists: () => true });
  assert.deepEqual([fieldsOf(split), rulesOf(split)], [["files"], ["too-many-subsystems"]]);
  assert.deepEqual(lintWith("  - atomaut:src/specs/spec-lint.ts", "  - atomaut:src/specs/spec-lint.ts\n  - atomaut:src/packaging/y.test.ts", { fileExists: () => true }).findings, []);
});

test("an empty `out_of_scope` is refused in each shape of empty, and a non-empty one is clean (the twin)", () => {
  for (const [label, replacement] of [["a missing key", ""], ["an empty list", "out_of_scope: []"], ["a bare key", "out_of_scope:"], ["a blank string", "out_of_scope: \"  \""]] as const) {
    assertEmptyOutOfScopeRefused(label, replacement);
  }
  assert.deepEqual(lintSpec(parsed(GOOD), dependencies()).findings, []);
});

function assertEmptyOutOfScopeRefused(label: string, replacement: string) {
  const result = lintSpec(parsed(GOOD.replace("out_of_scope:\n  - wiring the lint into row-file", () => replacement)), dependencies());
  assert.deepEqual(fieldsOf(result), ["out_of_scope"], label);
  assert.deepEqual(rulesOf(result), label === "a missing key" ? ["empty-out-of-scope"] : ["empty-out-of-scope"], label);
}

test("a missing required field names the field: `files`, `tests`, `run`", () => {
  const result = lintSpec(parsed("out_of_scope:\n  - x"), dependencies());
  assert.deepEqual(fieldsOf(result).toSorted(compareCodeUnits), ["files", "run", "tests"]);
  assert.ok(rulesOf(result).every((rule) => rule === "missing"));
});

const rowBody = (block: string) => `## What it is\n\nprose\n\n\`\`\`spec\n${block}\n\`\`\`\n\n## Region\nsrc/a.ts\n`;

test("a row with no block is `none`, and is refused only when the CALLER says it is a build row", () => {
  assert.deepEqual(lintRowBody("## Region\nsrc/a.ts", dependencies()), { status: "none" });
  assert.equal(specLintRefusalReason("## Region\nsrc/a.ts", 7, { deps: dependencies() }), null, "a decomposition row is exempt by saying nothing");
  assert.match(specLintRefusalReason("## Region\nsrc/a.ts", 7, { deps: dependencies(), requireBlock: true }) ?? "", /build row and carries no fenced `spec` block/);
});

test("two blocks, and a block the reader cannot read, are refused on `spec` with the reader's line", () => {
  const two = lintRowBody(`${rowBody(GOOD)}\n${rowBody(GOOD)}`, dependencies());
  assert.deepEqual(two.status === "linted" ? rulesOf(two) : null, ["multiple-blocks"]);
  const broken = lintRowBody(rowBody("files:\n  - a\nrun: |\n  x"), dependencies());
  if (broken.status !== "linted") throw new Error("a block was present, so the row must have been linted");
  assert.deepEqual([fieldsOf(broken), rulesOf(broken)], [["spec"], ["unreadable"]]);
  assert.match(broken.findings[0].message, /^line 3: /);
});

test("the refusal reads as row-file's own, names every field, and says nothing was changed; a clean row is `null`", () => {
  assert.equal(specLintRefusalReason(rowBody(GOOD), 5117, { deps: dependencies() }), null);
  const reason = specLintRefusalReason(rowBody(GOOD.replace("out_of_scope:\n  - wiring the lint into row-file", "")
    .replace("then: it returns a finding with rule `no-assertion` on `tests.cases[0].then`", "then: it works")), 5117, { deps: dependencies() }) ?? "";
  assert.match(reason, /^row-file: REFUSING to promote -- #5117's `spec` block fails the spec lint \(rows\.specLint\), 2 finding\(s\):/);
  assert.match(reason, /- tests\.cases\[0\]\.then \(no-assertion\)/);
  assert.match(reason, /- out_of_scope \(empty-out-of-scope\)/);
  assert.match(reason, /Nothing was changed\.$/);
});

test("`rows.specLint` is on only when exactly `true`: absent, false, a string, and unreadable text are all off", () => {
  assert.equal(SPEC_LINT_FLAG, "rows.specLint");
  assert.equal(isSpecLintFlagOn('{"rows":{"specLint":true}}'), true);
  for (const text of ['{}', '{"rows":{}}', '{"rows":{"specLint":false}}', '{"rows":{"specLint":"true"}}', "not json", ""]) assert.equal(isSpecLintFlagOn(text), false, text);
});

const MACHINE_ANSWERS = [
  { name: "bash -n parses a valid line", answer: () => bashParses("echo ok && true"), expected: true },
  { name: "bash -n refuses a line that does not parse", answer: () => bashParses("if then fi ("), expected: false },
  { name: "PATH finds node", answer: () => isExecutableOnPath("node"), expected: true },
  { name: "PATH does not find a ghost program", answer: () => isExecutableOnPath("definitely-not-a-program-5117"), expected: false },
];

testEach("the machine's answers: `bash -n` parses without running, PATH finds node and not a ghost", MACHINE_ANSWERS, (c) => {
  assert.equal(c.answer(), c.expected);
});

test("the checkout's answers: a file under a declared root exists, a missing one does not, a prefix with no root is `null`", () => {
  const directory = mkdtempSync(join(tmpdir(), "spec-lint-"));
  try {
    assertCheckoutAnswers(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertCheckoutAnswers(directory: string) {
  mkdirSync(join(directory, "src"));
  writeFileSync(join(directory, "src", "x.ts"), "");
  const real = machineDependencies({ "": directory, other: directory });
  assert.equal(real.fileExists("src/x.ts"), true);
  assert.equal(real.fileExists("other:src/x.ts"), true);
  assert.equal(real.fileExists("src/gone.ts"), false);
  assert.equal(real.fileExists("unknown-repo:src/x.ts"), null, "no checkout declared for the prefix: could not tell, which is not absent");
}

test("below the threshold the verdict warns: it labels `spec:review` and wakes product-manager", () => {
  assert.equal(SPEC_REVIEW_THRESHOLD, 3);
  for (const score of [1, 2]) {
    const verdict = specReviewVerdict({ value: score, fellBack: false });
    assert.ok(verdict.warn && verdict.label === SPEC_REVIEW_LABEL && verdict.wake === SPEC_REVIEW_WAKE && verdict.score === score);
  }
  assert.equal(SPEC_REVIEW_LABEL, "spec:review");
  assert.equal(SPEC_REVIEW_WAKE, "product-manager");
});

test("at or above the threshold, on a fallback, on no answer and on a value that is no score, there is NO warning (the twins)", () => {
  for (const score of [3, 4, 5]) assert.equal(specReviewVerdict({ value: score, fellBack: false }).warn, false, String(score));
  assert.equal(specReviewVerdict({ value: 1, fellBack: true }).warn, false, "a fallback is no reading, whatever number it carries");
  assert.equal(specReviewVerdict(null).warn, false);
  for (const value of ["low", 0, 6, NaN]) assert.equal(specReviewVerdict({ value, fellBack: false }).warn, false, String(value));
});

test("the question is the row's sentence over five levels, and its fallback is not a warning", () => {
  const question = specReviewQuestion();
  assert.equal(question.type, "score");
  assert.equal(question.levels.length, 5);
  assert.match(question.instructions, /Could an engineer who has never seen this repo build this from the spec alone, with no questions\?/);
  assert.ok(question.fallback >= SPEC_REVIEW_THRESHOLD);
});

test("`reviewSpec` asks once with the question and the spec, returns the verdict, and a throwing provider is no warning and no throw", async () => {
  const seen: string[] = [];
  const low = await reviewSpec("the spec", async (question, text) => {
    seen.push(question.type, text);
    return { value: 2, fellBack: false };
  });
  assert.deepEqual(seen, ["score", "the spec"]);
  assert.ok(low.warn);
  const down = await reviewSpec("the spec", async () => {
    throw new Error("503 from the provider\nstack");
  });
  assert.equal(down.warn, false);
  assert.match(down.reason, /could not be asked \(503 from the provider\)/);
});
