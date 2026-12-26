// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `GH_TOKEN` appears only as the string example of a leading assignment; this file spawns no `gh` and reads no token
/**
 * `commandExists` is injectable so these tests never depend on what happens to be installed on whichever machine runs the suite.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { classifyCommand, acceptanceReport } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { RESOURCES } from "../../project/project-vocabulary.ts";

/** The resource ban is a11ign's own (`vocabulary.resources` of its declaration, which the acceptance fixture leaves empty by design), so with none declared there is no fleet/lab/corpus refusal to assert. */
const SKIP_NO_RESOURCES = RESOURCES.length > 0 ? false
  : "the project declares no vocabulary.resources (the acceptance fixture has none by design), so there is no fleet/lab/corpus refusal to assert";

test("classifyCommand: THE MEASUREMENT -- a prose summary line is prose, not runnable", () => {
  const result = classifyCommand("full suite green, 3306 pass 0 fail", { commandExists: onlyResolves() });
  assert.equal(result.verdict, "prose");
  assert.match(((result)).reason, /no executable "full"/);
});

test('classifyCommand: THE MEASUREMENT -- "the guard bites" is prose, no executable "the"', () => {
  const result = classifyCommand("the guard bites", { commandExists: onlyResolves() });
  assert.equal(result.verdict, "prose");
  assert.match(((result)).reason, /no executable "the"/);
});

test("classifyCommand: a real, resolvable command is still runnable", () => {
  const result = classifyCommand("npx tsx --test packages/lab/src/packaging/foo.test.ts",
    { commandExists: onlyResolves("npx") });
  assert.deepEqual(result, { verdict: "runnable" });
});

test("classifyCommand: THE ECHO CASE -- a real executable command, flagged because it cannot verify anything", () => {
  const result = classifyCommand("echo full suite green, 3306 pass 0 fail", { commandExists: onlyResolves("echo") });
  assert.equal(result.verdict, "prose", "echo IS a real executable -- command -v alone would call this runnable");
  assert.match(((result)).reason, /cannot verify anything/);
});

test("classifyCommand: every named unverifiable builtin is caught, not just echo", () => {
  for (const builtin of ["echo", "true", ":", "test", "time", "["]) assertFlaggedAsUnverifiable(builtin);
});

function assertFlaggedAsUnverifiable(builtin: string): void {
  const result = classifyCommand(`${builtin} something`, { commandExists: onlyResolves(builtin) });
  assert.equal(result.verdict, "prose", `${builtin} must be flagged`);
  assert.match(((result)).reason, /cannot verify anything/, builtin);
}

/**
 * A fake `commandExists` that only ever finds the named tokens -- deterministic, independent of $PATH.
 * @param names the tokens the fake finds
 */
function onlyResolves(...names: string[]) {
  return (token: string) => names.includes(token);
}

test("classifyCommand: `:` alone (no arguments) is still caught -- the exit-0-silently case", () => {
  const result = classifyCommand(":", { commandExists: onlyResolves(":") });
  assert.equal(result.verdict, "prose");
});

test("classifyCommand: a leading VAR=value assignment is skipped when finding the real command", () => {
  const result = classifyCommand('A11Y_ALLOW_ARMED_PUSH="deliberate" git push',
    { commandExists: onlyResolves("git") });
  assert.deepEqual(result, { verdict: "runnable" },
    "the assignment itself must never be looked up as if it were the executable");
});

test("classifyCommand: MULTIPLE leading assignments are all skipped", () => {
  const result = classifyCommand("GH_TOKEN=x PYTHONDONTWRITEBYTECODE=1 pytest -q",
    { commandExists: onlyResolves("pytest") });
  assert.deepEqual(result, { verdict: "runnable" });
});

test("classifyCommand: a bare assignment with NOTHING after it is prose (no real token at all)", () => {
  const result = classifyCommand("A11Y_ALLOW_ARMED_PUSH=\"deliberate\"", { commandExists: onlyResolves() });
  assert.equal(result.verdict, "prose");
});

test("classifyCommand: fleet/lab/corpus patterns are still REFUSED, never reclassified as prose", { skip: SKIP_NO_RESOURCES }, () => {
  const result = classifyCommand("npm run fleet:deploy", { commandExists: onlyResolves("npm") });
  assert.equal(result.verdict, "refused");
});

test("acceptanceReport: THE MEASUREMENT, composed -- a prose Acceptance: line is ok:false and never run", () => {
  let isCalled = false;
  const report = acceptanceReport("Acceptance: full suite green, 3306 pass 0 fail",
    () => { isCalled = true; return 0; }, { commandExists: onlyResolves() });
  assert.equal(report.ok, false);
  assert.equal(isCalled, false, "a prose line must never reach the real runner");
  assert.match(report.lines[0], /^ACCEPTANCE: "full suite green, 3306 pass 0 fail" is not a command/);
});

test("acceptanceReport: THE ECHO CASE, composed -- a bare echo under Acceptance does NOT produce ok:true", () => {
  let isCalled = false;
  const report = acceptanceReport("Acceptance: echo full suite green, 3306 pass 0 fail",
    () => { isCalled = true; return 0; }, { commandExists: onlyResolves("echo") });
  assert.equal(report.ok, false, "this is the exact defect #446 measured: echo exits 0 and used to read as a pass");
  assert.equal(isCalled, false, "echo's own exit code must never be trusted as a verdict");
  assert.match(report.lines[0], /cannot verify anything/);
});

test("acceptanceReport: a real command is UNAFFECTED -- still runs, still decides the verdict by its exit code", () => {
  let seen = "";
  const report = acceptanceReport('Acceptance: node -e "process.exit(0)"',
    (command) => { seen = command; return 0; }, { commandExists: onlyResolves("node") });
  assert.equal(report.ok, true);
  assert.equal(seen, 'node -e "process.exit(0)"');
  assert.match(report.lines[0], /^ACCEPTANCE: RAN/);
});

test("acceptanceReport: a prose Refutation: line is caught the same way as an Acceptance: one", () => {
  const body = 'Acceptance: node -e "process.exit(0)"\nRefutation: it definitely refuses';
  let isRefutationCalled = false;
  const report = acceptanceReport(body, (command) => {
    if (command.includes("refuses")) isRefutationCalled = true;
    return 0;
  }, { commandExists: onlyResolves("node") });
  assert.equal(report.ok, false, "a prose Refutation line is exactly as unsupported a claim as a prose Acceptance one");
  assert.equal(isRefutationCalled, false);
  assert.match(report.lines[1], /^REFUTATION: "it definitely refuses" is not a command/);
});

test("acceptanceReport: prose and a real failing command together -- both are reported, both fail the report", () => {
  const body = "Acceptance:\nfull suite green\nnode -e \"process.exit(1)\"\n";
  const report = acceptanceReport(body, () => 1, { commandExists: onlyResolves("node") });
  assert.equal(report.ok, false);
  assert.equal(report.lines.length, 2);
  assert.match(report.lines[0], /is not a command/);
  assert.match(report.lines[1], /^ACCEPTANCE: RAN .* -> fail/);
});

test("MUTATION TARGET: without the prose check, a real command-shaped denylist alone cannot see this defect", () => {
  const FLEET_LAB_LIKE = [/\bfleet:/, /\blab:/];
  const denylistOnly = (command: string) =>
    FLEET_LAB_LIKE.some((p) => p.test(command)) ? "refused" : "runnable";
  assert.equal(denylistOnly("full suite green, 3306 pass 0 fail"), "runnable",
    "documents why a denylist alone cannot catch this -- nothing about prose matches a fleet/lab pattern");
});
