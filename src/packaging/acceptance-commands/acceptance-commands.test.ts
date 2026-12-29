/**
 * The three outcomes RAN, REFUSED and MISSING must never collapse into two.
 * Requirements come from the import closure, because an author may not know that a test needs a capability, and a declaration would then be missing.
 * Test names and fixture strings must not spell a fingerprinted identifier, or the resolver's name followed by `(`, since the closure derivation reads them as code.
 * Fixtures are written by the tests, except `corpus-settled.mjs`, since a tree file can stop asking the question and turn a test red.
 * The classifier refuses `npm run mutate` by design, because in a Refutation section its exit 0 means the guard bites.
 * A script chained through the project's pnpm passthrough is a delegation, so the resolver must follow it, or a project cannot change `test` without turning its own CI red.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { acceptanceReport } from "../../acceptance-commands/acceptance-report-and-closure/body-sections-report.ts";
import { classifyCommand, testFileArgumentsResolve } from "../../acceptance-commands/acceptance-report-and-closure/command-line-checks.ts";
import { closureRequirementMessage, deriveClosureRequirements } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { extractAcceptanceSection } from "../../acceptance-commands/suite-and-checkout-commands/pr-body-section-reading.ts";
import { REAL_FILE, SKIP_FIXTURE, startFixtureProject } from "./acceptance-commands-fixture.ts";

const THIS_FILE = fileURLToPath(import.meta.url);

/** Composes a report for `body` with every command exiting 0, counting how many `run` was handed. */
function reportCountingRuns(body: string) {
  let runs = 0;
  const report = acceptanceReport(body, () => { runs += 1; return 0; });
  return { report, runs };
}

const fixtureProject = startFixtureProject();
after(fixtureProject.restore);

test("classifyCommand: an ordinary test/build command is runnable", () => {
  assert.deepEqual(classifyCommand("npx tsx --test packages/lab/src/packaging/foo.test.ts"),
    { verdict: "runnable" });
});

test("classifyCommand: THE #353 RESOURCE BAN -- every fleet/lab pattern is refused, named", { skip: SKIP_FIXTURE }, () => {
  const cases = [
    "npm run fleet:deploy",
    "npm run lab:job -- -e job=capture",
    "npm run training:capture",
    "npm run worker:deploy",
    "npm run evidence:check -- http://worker",
    "npm run gate:stability",
    "npm run capture:check -- --worker=http://x",
  ];
  for (const command of cases) assertRefusedWithReason(command);
});

function assertRefusedWithReason(command: string) {
  const result = classifyCommand(command);
  assert.equal(result.verdict, "refused", `expected ${command} to be refused`);
  assert.ok(((result)).reason.length > 0, `${command} must name a reason`);
}

test("classifyCommand: THE #353 CORPUS BAN -- every runs/-reading gate is refused, named", () => {
  const cases = [
    "npm run rules:gate",
    "npm run rules:coverage",
    "npm run training:check-signals",
    "npm run corpus:starvation",
    "npm run scorer:shortcuts",
  ];
  for (const command of cases) {
    const result = classifyCommand(command);
    assert.equal(result.verdict, "refused", `expected ${command} to be refused`);
  }
});

test("classifyCommand: #2473 the check-signals GATE stays refused in every spelling that runs it", () => {
  for (const command of [
    "npm run check-signals",
    "npm run check-signals -- --require-complete",
    "npm run training:check-signals:complete",
    "node packages/lab/src/training/check-signals.mjs",
    "node packages/lab/src/training/check-signals.mjs --require-complete",
  ]) {
    assert.equal(classifyCommand(command).verdict, "refused", `expected ${command} to be refused`);
  }
});

test("classifyCommand: #2473 a test FILE whose name merely begins `check-signals-` is runnable -- `-` is a "
  + "word boundary, so the bare word refused it as \"reads runs/\" though its closure never reaches runs/", () => {
  for (const command of [
    "npx tsx --test packages/lab/src/training/check-signals-pipe.test.ts",
    "npx tsx --test packages/lab/src/training/check-signals.test.ts",
  ]) {
    assert.deepEqual(classifyCommand(command), { verdict: "runnable" }, `expected ${command} to be runnable`);
  }
});

test("classifyCommand: a command that merely MENTIONS a banned word without the pattern is still runnable", () => {
  assert.deepEqual(classifyCommand("npx tsx --test packages/worker-fleet/src/cli-flags.test.ts"),
    { verdict: "runnable" });
});

test("classifyCommand: #1860 a genuine corpus-backup invocation is still refused, named", { skip: SKIP_FIXTURE }, () => {
  for (const command of [
    "node packages/lab/scripts/corpus-backup.mjs",
    "npm run corpus:backup",
    "A11Y_CORPUS_REMOTE=/mnt/pve/backup/a11y npm run corpus:backup",
  ]) assertRefusedAsCorpusBackup(command);
});

function assertRefusedAsCorpusBackup(command: string) {
  const result = classifyCommand(command);
  assert.equal(result.verdict, "refused", `expected ${command} to be refused`);
  assert.match(((result)).reason, /corpus backup/);
}

test("classifyCommand: #1860 a test file merely NAMED after corpus-backup is still runnable -- the exact "
  + "false positive that refused #1860's own acceptance command on `corpus-backup.test.ts`", () => {
  assert.deepEqual(
    classifyCommand("npx rstest run --config scripts/rstest/rstest.config.ts "
      + "--include packages/lab/src/packaging/corpus-backup.test.ts"),
    { verdict: "runnable" });
});

test("extractAcceptanceSection: no Acceptance: line anywhere is MISSING", () => {
  assert.deepEqual(extractAcceptanceSection("Just a PR body with no acceptance section."), { kind: "missing" });
});

test("extractAcceptanceSection: undefined/null body is MISSING, never a crash", () => {
  assert.deepEqual(extractAcceptanceSection(null), { kind: "missing" });
  assert.deepEqual(extractAcceptanceSection(null), { kind: "missing" });
});

test("extractAcceptanceSection: THE #353 PROOF SHAPE -- an inline command on the header's own line", () => {
  assert.deepEqual(extractAcceptanceSection('Acceptance: node -e "process.exit(1)"'),
    { kind: "commands", commands: ['node -e "process.exit(1)"'] });
});

test("extractAcceptanceSection: a bare header followed by one command on the next line", () => {
  const body = "## What\n\nSome prose.\n\nAcceptance:\nnpx tsx --test packages/lab/src/packaging/foo.test.ts\n\nMutation:\nnpm run mutate -- --file=x\n";
  assert.deepEqual(extractAcceptanceSection(body),
    { kind: "commands", commands: ["npx tsx --test packages/lab/src/packaging/foo.test.ts"] });
});

test("extractAcceptanceSection: multiple commands, one per line, stop at the blank line", () => {
  const body = "Acceptance:\nnpx tsx --test a.test.ts\nnpx tsx --test b.test.ts\n\nMore prose after a blank line.";
  assert.deepEqual(extractAcceptanceSection(body),
    { kind: "commands", commands: ["npx tsx --test a.test.ts", "npx tsx --test b.test.ts"] });
});

test("extractAcceptanceSection: stops at a Mutation: header even with no blank line between", () => {
  const body = "Acceptance:\nnpx tsx --test a.test.ts\nMutation:\nnpm run mutate -- --file=x";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("extractAcceptanceSection: stops at a markdown heading", () => {
  const body = "Acceptance:\nnpx tsx --test a.test.ts\n## Next section\nmore text";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("extractAcceptanceSection: fenced code delimiters are stripped, not treated as commands", () => {
  const body = "Acceptance:\n```shell\nnpx tsx --test a.test.ts\n```\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("extractAcceptanceSection: comment lines INSIDE A FENCE are skipped, not run as commands", () => {
  const body = "Acceptance:\n```shell\n# 1. explain what this does\nnpx tsx --test a.test.ts\n# 2. a second note\n```\n";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("extractAcceptanceSection: ACCEPTANCE (follow-up) -- an unfilled HTML-comment template is MISSING, "
  + "never a command", () => {
  const body = "Acceptance:\n<!-- one command per line -->";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "missing" });
});

test("extractAcceptanceSection: MUTATION TARGET -- an HTML comment is stripped even OUTSIDE a fence, "
  + "unlike `#` which reads as a heading there", () => {
  const body = "Acceptance:\n<!-- one command per line -->\nnpx tsx --test a.test.ts";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test("extractAcceptanceSection: a MULTI-LINE HTML comment is stripped in full, not just its first line", () => {
  const body = "Acceptance:\n<!--\n  one command per line\n  see CONTRIBUTING.md\n-->\nnpx tsx --test a.test.ts";
  assert.deepEqual(extractAcceptanceSection(body), { kind: "commands", commands: ["npx tsx --test a.test.ts"] });
});

test('extractAcceptanceSection: "Acceptance: none — <reason>" is a deliberate, honest opt-out', () => {
  assert.deepEqual(extractAcceptanceSection("Acceptance: none — this PR only reorders comments, nothing to run"),
    { kind: "none", reason: "this PR only reorders comments, nothing to run" });
});

test('extractAcceptanceSection: "none" with a plain hyphen is accepted the same way', () => {
  assert.deepEqual(extractAcceptanceSection("Acceptance: none - docs only"), { kind: "none", reason: "docs only" });
});

test("extractAcceptanceSection: MUTATION TARGET -- \"none\" with NO reason is MISSING, not a free pass", () => {
  assert.deepEqual(extractAcceptanceSection("Acceptance: none"), { kind: "missing" });
  assert.deepEqual(extractAcceptanceSection("Acceptance: none —"), { kind: "missing" });
});

test("extractAcceptanceSection: a bare header with nothing usable under it is MISSING", () => {
  assert.deepEqual(extractAcceptanceSection("Acceptance:\n\nMutation:\nnpm run mutate -- --file=x"),
    { kind: "missing" });
  assert.deepEqual(extractAcceptanceSection("Acceptance:\n# only a comment, no real command\n"),
    { kind: "missing" });
});

test("extractAcceptanceSection: bolded/markdown-emphasised headers are recognised too", () => {
  assert.deepEqual(extractAcceptanceSection('**Acceptance:** node -e "process.exit(0)"'),
    { kind: "commands", commands: ['node -e "process.exit(0)"'] });
});

test("acceptanceReport: MISSING -> ok:false, exactly the MISSING line, and `run` is never called", () => {
  let isCalled = false;
  const report = acceptanceReport("no acceptance section here", () => { isCalled = true; return 0; });
  assert.equal(report.ok, false);
  assert.deepEqual(report.lines, ["ACCEPTANCE: MISSING"]);
  assert.equal(isCalled, false, "a MISSING body must never invoke run() at all");
});

test("acceptanceReport: a stated none is ok:true and names the reason", () => {
  const report = acceptanceReport("Acceptance: none — nothing to run", () => 0);
  assert.equal(report.ok, true);
  assert.deepEqual(report.lines, ["ACCEPTANCE: NONE -> nothing to run"]);
});

test("acceptanceReport: THE #353 PROOF -- a command that exits nonzero fails the whole report", () => {
  const report = acceptanceReport('Acceptance: node -e "process.exit(1)"', () => 1);
  assert.equal(report.ok, false);
  assert.match(report.lines[0], /^ACCEPTANCE: RAN .* -> fail \(exit 1\)$/);
});

test("acceptanceReport: a command that exits zero passes the report", () => {
  const report = acceptanceReport('Acceptance: node -e "process.exit(0)"', () => 0);
  assert.equal(report.ok, true);
  assert.match(report.lines[0], /^ACCEPTANCE: RAN .* -> pass \(exit 0\)$/);
});

test("acceptanceReport: a REFUSED command never calls run(), and does not fail the report on its own", { skip: SKIP_FIXTURE }, () => {
  const called: string[] = [];
  const report = acceptanceReport(
    "Acceptance:\nnpm run fleet:deploy\nnode -e \"process.exit(0)\"\n",
    (command) => { called.push(command); return 0; });
  assert.deepEqual(called.filter((c) => c.includes("fleet")), [],
    "a refused command must never actually execute");
  assert.equal(report.ok, true,
    "REFUSED is not a pass and not a failure -- beside a command that RAN it must not block a merge");
  assert.match(report.lines[0], /^ACCEPTANCE: REFUSED npm run fleet:deploy -> /);
});

test("acceptanceReport: REFUSED and a real failure together -- the real failure decides, REFUSED is still just named", { skip: SKIP_FIXTURE }, () => {
  const body = "Acceptance:\nnpm run fleet:deploy\nnode -e \"process.exit(1)\"\n";
  const report = acceptanceReport(body, (command) => (command.includes("fleet") ? 0 : 1));
  assert.equal(report.ok, false, "the real, runnable command failing must still fail the whole report");
  assert.equal(report.lines.length, 2);
  assert.match(report.lines[0], /^ACCEPTANCE: REFUSED/);
  assert.match(report.lines[1], /^ACCEPTANCE: RAN .* -> fail/);
});

test("acceptanceReport: multiple runnable commands all pass -> ok:true, one line each", () => {
  const body = "Acceptance:\nnode -e \"process.exit(0)\"\nnode -e \"process.exit(0)\"\n";
  const { report, runs } = reportCountingRuns(body);
  assert.equal(report.ok, true);
  assert.equal(runs, 2);
  assert.equal(report.lines.length, 2);
});

test("testFileArgumentsResolve: a non-tsx command is untouched -- ok:true, never inspects its arguments", () => {
  assert.deepEqual(testFileArgumentsResolve("npm run lint"), { ok: true });
  assert.deepEqual(testFileArgumentsResolve("node -e \"process.exit(0)\""), { ok: true });
});

test("testFileArgumentsResolve: a real file resolves -- ok:true", () => {
  assert.deepEqual(testFileArgumentsResolve(`npx tsx --test ${REAL_FILE}`), { ok: true });
});

test("testFileArgumentsResolve: THE #350 SHAPE -- a glob matching nothing is caught, never silently ok", () => {
  const result = testFileArgumentsResolve(
    'npx tsx --test "packages/lab/src/packaging/nothing-matches-this-*.test.ts"');
  assert.equal(result.ok, false);
  assert.ok("missing" in result && result.missing.length > 0);
});

test("testFileArgumentsResolve: a literal missing path is caught the same way as a missing glob", () => {
  const result = testFileArgumentsResolve("npx tsx --test packages/lab/src/packaging/does-not-exist.test.ts");
  assert.equal(result.ok, false);
});

test("testFileArgumentsResolve: MUTATION TARGET -- one real file mixed with one missing file must still be caught", () => {
  const result = testFileArgumentsResolve(
    `npx tsx --test ${REAL_FILE} packages/lab/src/packaging/does-not-exist.test.ts`);
  assert.equal(result.ok, false);
  assert.ok("missing" in result, "a mixed real/missing line is a FILE failure, not an unparseable one");
  assert.deepEqual(result.missing, ["packages/lab/src/packaging/does-not-exist.test.ts"]);
});

test("testFileArgumentsResolve: flags are never treated as file arguments", () => {
  assert.deepEqual(testFileArgumentsResolve(`npx tsx --test --test-concurrency=4 ${REAL_FILE}`), { ok: true });
});

test("acceptanceReport: a tsx --test command matching nothing fails the report WITHOUT calling run()", () => {
  const body = 'Acceptance:\nnpx tsx --test "packages/lab/src/packaging/nothing-matches-this-*.test.ts"\n';
  const { report, runs } = reportCountingRuns(body);
  assert.equal(report.ok, false);
  assert.equal(runs, 0, "a command already known to be bogus must never actually run");
  assert.match(report.lines[0], /matched no file/);
});

test("#621 SELF-REFERENCE REGRESSION: acceptance-commands.ts describes the three fingerprinted "
  + "identifiers (the GitHub token env var, the runs-root override vars, the shallow-checkout flag) in "
  + "its OWN comments and regex literals, and acceptance-commands.test.ts imports it -- the derivation "
  + "must not read its own describing code as performing the operations it describes. Found live: the "
  + "first version of this row derived a requirement from acceptance-commands.ts's own comment prose, "
  + "and separately from its own regex-literal SOURCE TEXT (comment-stripping cannot fix that half -- the "
  + "fingerprint is real code). Both classes are fixed; this pins zero derived requirements for the file "
  + "that defines them.", () => {
  const hits = deriveClosureRequirements(THIS_FILE);
  assert.deepEqual(hits, [], `acceptance-commands.test.ts must derive NOTHING from its own closure -- `
    + `found: ${hits.map((h) => closureRequirementMessage(h)).join("; ")}`);
});
