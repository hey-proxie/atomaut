// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here calls `gh(` or spawns it, since `checkBody` is handed an injected `run`.
 * Without the `no-token` line above, the capability gate refuses any Acceptance that runs this file.
 * A Refutation command must exit non-zero to pass, and one that exits 0 fails the job, because a guard shown not to bite is the finding.
 * `npm run mutate` exits 0 when a guard bites, the opposite convention, so naming it on a Refutation line would invert the verdict and is refused at parse time.
 * A guard that does not bite exits 1, which Refutation reads as REFUSED, the passing state, so the mistake is silent.
 * The tests in this file use `node -e` rather than `npm test`, because the capability gate refuses a whole-suite command in a job without the corpus or a token.
 * Refutation shares Acceptance's parser rather than a second dialect, because a second parser would need every fix again, silently.
 * `pr:open` fails a body at open time through the same `acceptanceReport` CI runs, so the rule cannot drift into a second copy.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { extractAcceptanceSection } from "../../acceptance-commands/suite-and-checkout-commands.ts";
import { extractRefutationSection, acceptanceReport, classifyCommand } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { RESOURCES } from "../../project/project-vocabulary.ts";
import type { ProjectBody } from "./acceptance-exit-code.types.ts";

/** The resource ban is a11ign's own (`vocabulary.resources` of its declaration, which the acceptance fixture leaves empty by design), so with none declared there is no fleet/lab/corpus refusal to assert. */
const SKIP_NO_RESOURCES = RESOURCES.length > 0 ? false
  : "the project declares no vocabulary.resources (the acceptance fixture has none by design), so there is no fleet/lab/corpus refusal to assert";


test("extractRefutationSection: no Refutation: line anywhere is MISSING -- and that is fine, it is optional", () => {
  assert.deepEqual(extractRefutationSection("Acceptance:\nnpm test\n"), { kind: "missing" });
});

test("extractRefutationSection: an inline command on the header's own line", () => {
  assert.deepEqual(extractRefutationSection("Refutation: node script.mjs --bad-input"),
    { kind: "commands", commands: ["node script.mjs --bad-input"] });
});

test("extractRefutationSection: a `## Refutation` markdown heading is a header, exactly as `## Acceptance` is", () => {
  const body = "## Refutation\n\nnode script.mjs --bad-input\n";
  assert.deepEqual(extractRefutationSection(body), { kind: "commands", commands: ["node script.mjs --bad-input"] });
});

test("extractRefutationSection: a stated none carries its reason", () => {
  assert.deepEqual(extractRefutationSection("Refutation: none — nothing this PR refuses"),
    { kind: "none", reason: "nothing this PR refuses" });
});

test("extractRefutationSection: a bare Refutation: line ends an in-progress Acceptance: block, "
  + "not swallowed as one more acceptance command", () => {
  const body = "Acceptance:\nnpm test\nRefutation:\nnode script.mjs --bad-input\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npm test"] });
  assert.deepEqual(extractRefutationSection(body), { kind: "commands", commands: ["node script.mjs --bad-input"] });
});


test("#540 extractRefutationSection: two Refutation: sections are DUPLICATE, not silently the first", () => {
  const body = "Refutation: node a.mjs\n\ntext\n\nRefutation: node b.mjs";
  assert.deepEqual(extractRefutationSection(body), {
    kind: "duplicate",
    occurrences: [
      { line: 1, text: "Refutation: node a.mjs" },
      { line: 5, text: "Refutation: node b.mjs" },
    ],
  });
});

test("#540 acceptanceReport: a DUPLICATE Refutation: fails the job even though Refutation: is otherwise "
  + "optional -- an ambiguous body is not the same as an absent one", () => {
  const body = 'Acceptance: node -e "process.exit(0)"\n\nRefutation: node a.mjs\n\ntext\n\nRefutation: node b.mjs';
  const report = acceptanceReport(body, () => 0);
  assert.equal(report.ok, false);
  assert.ok(report.lines.some((line) => line.startsWith("REFUTATION: DUPLICATE")));
});

test("#540 acceptanceReport: a DUPLICATE Refutation: still reports the Acceptance: result, "
  + "since the two sections are independent facts about the same body", () => {
  const body = 'Acceptance: node -e "process.exit(0)"\n\nRefutation: node a.mjs\n\ntext\n\nRefutation: node b.mjs';
  const report = acceptanceReport(body, () => 0);
  assert.ok(report.lines.some((line) => line.startsWith("ACCEPTANCE: RAN")),
    "the valid Acceptance: section must still run and report, independent of Refutation:'s ambiguity");
});


test("acceptanceReport: no Refutation: section at all -- no REFUTATION line, ok unaffected", () => {
  const report = acceptanceReport('Acceptance: node -e "process.exit(0)"', () => 0);
  assert.equal(report.ok, true);
  assert.deepEqual(report.lines, ['ACCEPTANCE: RAN node -e "process.exit(0)" -> pass (exit 0)']);
});

test("acceptanceReport: THE #438 PROOF -- a Refutation: command that exits NON-ZERO passes, printed as refused", () => {
  const body = 'Acceptance: node -e "process.exit(0)"\nRefutation: node -e "process.exit(1)"';
  const report = acceptanceReport(body, (command) => (command.includes('"process.exit(1)"') ? 1 : 0));
  assert.equal(report.ok, true);
  assert.match(report.lines[1], /^REFUTATION: RAN .* -> refused \(exit 1\)$/);
});

test("acceptanceReport: MUTATION TARGET -- a Refutation: command that exits ZERO FAILS the report, "
  + "because a guard shown not to bite is the finding this section exists to catch", () => {
  const body = 'Acceptance: node -e "process.exit(0)"\nRefutation: node -e "process.exit(0)"';
  const report = acceptanceReport(body, () => 0);
  assert.equal(report.ok, false, "an unrefuted Refutation: command must fail the whole report");
  assert.match(report.lines[1], /^REFUTATION: RAN .* -> fail \(did not refuse\) \(exit 0\)$/);
});

test("acceptanceReport: an ordinary Acceptance: command is unaffected in both directions -- "
  + "exit 0 still passes, exit non-zero still fails, exactly as before #438", () => {
  const passing = acceptanceReport('Acceptance: node -e "process.exit(0)"', () => 0);
  assert.equal(passing.ok, true);
  assert.match(passing.lines[0], /-> pass \(exit 0\)$/);

  const failing = acceptanceReport('Acceptance: node -e "process.exit(1)"', () => 1);
  assert.equal(failing.ok, false);
  assert.match(failing.lines[0], /-> fail \(exit 1\)$/);
});

test("acceptanceReport: a stated Refutation: none is ok:true and names the reason, printed as its own line", () => {
  const body = 'Acceptance: node -e "process.exit(0)"\nRefutation: none — nothing this PR refuses';
  const report = acceptanceReport(body, () => 0);
  assert.equal(report.ok, true);
  assert.deepEqual(report.lines[1], "REFUTATION: NONE -> nothing this PR refuses");
});

test("acceptanceReport: a REFUSED Refutation: command (fleet/lab/corpus) never calls run(), "
  + "and does not fail the report on its own", { skip: SKIP_NO_RESOURCES }, () => {
  let isCalled = false;
  const body = 'Acceptance: node -e "process.exit(0)"\nRefutation:\nnpm run fleet:deploy\n';
  const report = acceptanceReport(body, (command) => { if (command.includes("fleet")) isCalled = true; return 0; });
  assert.equal(isCalled, false, "a refused refutation command must never actually execute");
  assert.equal(report.ok, true);
  assert.match(report.lines[1], /^REFUTATION: REFUSED npm run fleet:deploy -> /);
});

test("acceptanceReport: Acceptance: MISSING still fails the whole report even when Refutation: is present "
  + "and would otherwise pass -- Acceptance is mandatory, Refutation is not", () => {
  const report = acceptanceReport("Refutation: node -e \"process.exit(1)\"", () => 1);
  assert.equal(report.ok, false);
  assert.equal(report.lines[0], "ACCEPTANCE: MISSING");
});

test("acceptanceReport: multiple Refutation: commands, one refused and one not -- "
  + "the unrefused one decides, the refused one is still reported on its own line", () => {
  const body = 'Acceptance: node -e "process.exit(0)"\nRefutation:\n'
    + 'node -e "process.exit(1)"\nnode -e "process.exit(0)"\n';
  const report = acceptanceReport(body, (command) => (command.includes('"process.exit(1)"') ? 1 : 0));
  assert.equal(report.ok, false);
  assert.equal(report.lines.length, 3);
  assert.match(report.lines[1], /-> refused \(exit 1\)$/);
  assert.match(report.lines[2], /-> fail \(did not refuse\) \(exit 0\)$/);
});


test("classifyCommand: MUTATION TARGET -- `npm run mutate` on a Refutation: section is REFUSED, named, "
  + "never treated as a runnable command whose exit code Refutation: could misread (#516's own stated "
  + "acceptance: refused, not runnable)", () => {
  const result = classifyCommand("npm run mutate -- --file=x --mutate='...' --test='...'",
    { section: "REFUTATION" });
  assert.equal(result.verdict, "refused");
  assert.match(((result)).reason, /inverts the Refutation: verdict/);
});

test("classifyCommand: the identical `mutate` command is untouched on Acceptance: (or with no section at "
  + "all) -- the inversion is specific to Refutation:'s success-is-non-zero convention", () => {
  const command = "npm run mutate -- --file=x --mutate='...' --test='...'";
  assert.deepEqual(classifyCommand(command, { section: "ACCEPTANCE" }), { verdict: "runnable" });
  assert.deepEqual(classifyCommand(command), { verdict: "runnable" });
});

test("classifyCommand: a bare invocation of packages/guards/src/mutation-check.mjs is caught the same way, "
  + "not just the npm script alias", () => {
  const result = classifyCommand("node packages/guards/src/mutation-check.mjs --file=x --mutate='...' --test='...'",
    { section: "REFUTATION" });
  assert.equal(result.verdict, "refused");
});

test("classifyCommand: a command that merely contains the word MUTATE inside an unrelated path is not "
  + "caught -- the pattern matches the invocation shape, not the bare word", () => {
  assert.deepEqual(classifyCommand("npx tsx --test packages/lab/src/packaging/mutate-fixture.test.ts",
    { section: "REFUTATION" }), { verdict: "runnable" });
});

test("classifyCommand: an already-NEGATED `! npm run mutate ...` is not caught by THIS check -- the "
  + "negation already un-inverts the exit code at the shell level, so this guard exists to catch the "
  + "unnegated collision, not to police the rejected #386/#440 negation idiom. `!` itself is not a real "
  + "executable, so classifyCommand's ordinary logic still calls it prose -- for an unrelated reason, "
  + "never `MUTATE_PATTERN`'s", () => {
  const result = classifyCommand("! npm run mutate -- --file=x --mutate='...' --test='...'",
    { section: "REFUTATION" });
  assert.notEqual(result.verdict, "refused", "the mutate/Refutation refusal must not fire on a negated line");
  assert.doesNotMatch("reason" in result ? result.reason : "", /inverts the Refutation: verdict/);
});

test("acceptanceReport: MUTATION TARGET -- a Refutation: line naming `npm run mutate` is REFUSED and "
  + "never calls run() for THAT command, rather than letting a real exit code be misread. Refused, like "
  + "a fleet/lab/corpus pattern, keeps ok:true -- this is the SAME mechanism, per #516's own acceptance", () => {
  let isMutateCalled = false;
  const body = 'Acceptance: node -e "process.exit(0)"\nRefutation:\n'
    + "npm run mutate -- --file=x --mutate='...' --test='...'\n";
  const report = acceptanceReport(body, (command) => {
    if (command.includes("mutate")) { isMutateCalled = true; return 1; }
    return 0;
  });
  assert.equal(isMutateCalled, false, "a refused refutation command must never actually execute");
  assert.equal(report.ok, true, "a REFUSED command is an honest \"not this job's to judge by\", like fleet/lab/corpus");
  assert.match(report.lines[1], /^REFUTATION: REFUSED npm run mutate .* -> inverts the Refutation: verdict/);
});

/**
 * Run `body` in a project whose `test` script names a glob that holds one test needing a token.
 * `npm test` is read from the working directory's `package.json` and expanded against its files, and the tool's own checkout has no `test` script, so the premise is built here rather than assumed from wherever this file runs.
 * An EMPTY population would pass the capability gate, which is the opposite of what the test below proves.
 *
 * @param body the code to run inside that project
 */
function inProjectWithTestScript<T>(body: ProjectBody<T>): T {
  const project = mkdtempSync(join(tmpdir(), "whole-suite-project-"));
  const before = process.cwd();
  try {
    enterProjectWithTokenTest(project);
    return body();
  } finally {
    process.chdir(before);
    rmSync(project, { recursive: true, force: true });
  }
}

function enterProjectWithTokenTest(project: string): void {
  writeFileSync(join(project, "package.json"), JSON.stringify({ scripts: { test: 'tsx --test "src/**/*.test.ts"' } }));
  mkdirSync(join(project, "src"));
  writeFileSync(join(project, "src", "needs-token.test.ts"), "// requires: token\nexport {};\n");
  process.chdir(project);
}

/**
 * The body is not an acceptance source any more, so `checkBody` is handed it as the file its diff adds under `.acceptance/`.
 *
 * @param body the text of the added acceptance file
 */
const asAddedFile = (body: string) => {
  const file = ".acceptance/agent~example-1.md";
  return { diff: { ok: true as const, files: [file], added: [file] }, readFile: () => body };
};

test("pr:open refuses a whole-suite acceptance line at open time, through the SAME report CI runs", async () => {
  const { checkBody } = await import("../../pulls/pr-open.ts");
  const wholeSuite = "Acceptance: npm test\n\nCloses: none — a reason";
  const refused = inProjectWithTestScript(() => checkBody(wholeSuite, { run: () => 0, ...asAddedFile(wholeSuite) }));
  assert.equal(refused.ok, false);
  assert.match(refused.lines.join("\n"), /Name the files this change is verified by/);

  const ordinary = 'Acceptance: node -e "process.exit(0)"\n\nCloses: none — a reason';
  const accepted = checkBody(ordinary, { run: () => 0, ...asAddedFile(ordinary) });
  assert.equal(accepted.ok, true, "the ordinary case must still open, or this refuses everything");
});
