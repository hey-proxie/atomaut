/**
 * Declared requirements (`// requires:`, `History: full`) and duplicate Acceptance sections, and what each does to the report.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { classifyCommand, acceptanceReport } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { extractAcceptanceSection, unmetCommandRequirements } from "../../acceptance-commands/suite-and-checkout-commands.ts";
import { testFileRequirements, unmetRequirements, hasFullHistoryDeclaration, jobCapabilities } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { startFixtureProject, REAL_FILE, HISTORY_FIXTURE } from "./acceptance-commands-fixture.ts";

const NO_HISTORY = { history: false, token: false, fleet: false };

const WITH_HISTORY = { history: true, token: false, fleet: false };

const fixtureProject = startFixtureProject();
after(fixtureProject.restore);

test("#510 testFileRequirements: parses a comma-separated `// requires:` header, trimmed", () => {
  assert.deepEqual(testFileRequirements("// requires: history, token\nrest of file"), ["history", "token"]);
});

test("#510 testFileRequirements: absent header is an empty list, not an error", () => {
  assert.deepEqual(testFileRequirements("no header here at all"), []);
});

test("#510 testFileRequirements: found ANYWHERE in the file, not windowed to the first few lines -- this "
  + "repo's own test files carry long doc-comment headers before any `//` line (see HISTORY_FIXTURE)", () => {
  const text = "/**\n * a long doc comment\n * spanning several lines\n */\n// requires: history\nimport x;";
  assert.deepEqual(testFileRequirements(text), ["history"]);
});

test("#510 unmetRequirements: an UNKNOWN requirement word reads as unmet, never silently satisfied -- a "
  + "typo must never read as \"needs nothing\"", () => {
  assert.deepEqual(unmetRequirements(["gpu"], WITH_HISTORY), ["gpu"]);
});

test("#510 unmetRequirements: a satisfied requirement is filtered out", () => {
  assert.deepEqual(unmetRequirements(["history"], WITH_HISTORY), []);
});

test("#510 unmetCommandRequirements: the REAL history fixture, against a job with no history, names "
  + "itself as the declaring file", () => {
  assert.deepEqual(
    unmetCommandRequirements(`npx tsx --test ${HISTORY_FIXTURE}`, NO_HISTORY),
    [{ requirement: "history", files: [HISTORY_FIXTURE] }]);
});

test("#510 unmetCommandRequirements: the same fixture against a job WITH history has nothing unmet", () => {
  assert.deepEqual(unmetCommandRequirements(`npx tsx --test ${HISTORY_FIXTURE}`, WITH_HISTORY), []);
});

test("#510 unmetCommandRequirements: a file with no `// requires:` header at all names nothing", () => {
  assert.deepEqual(unmetCommandRequirements(`npx tsx --test ${REAL_FILE}`, NO_HISTORY), []);
});

test("#510 unmetCommandRequirements: a non-`tsx --test` command is never inspected", () => {
  assert.deepEqual(unmetCommandRequirements("npm run lint", NO_HISTORY), []);
});

test("#510 classifyCommand: the real history fixture is REFUSED, named, when the job has no history", () => {
  const result = classifyCommand(`npx tsx --test ${HISTORY_FIXTURE}`, { capabilities: NO_HISTORY });
  assert.equal(result.verdict, "refused");
  assert.match(((result)).reason, /`history`/);
  assert.match(((result)).reason, /pre-push-resolve-toward-main\.test\.ts/);
});

test("#510 classifyCommand: MUTATION TARGET -- the identical command is runnable once history is "
  + "available", () => {
  assert.deepEqual(classifyCommand(`npx tsx --test ${HISTORY_FIXTURE}`, { capabilities: WITH_HISTORY }),
    { verdict: "runnable" });
});

test("#510 classifyCommand: defaults to FULL_CAPABILITIES when no capabilities are passed, so every "
  + "existing caller/test that never mentions capabilities is unaffected", () => {
  assert.deepEqual(classifyCommand(`npx tsx --test ${HISTORY_FIXTURE}`), { verdict: "runnable" });
});

test("#510 classifyCommand: a hypothetical `requires: token` is refused the same way, proven at the "
  + "pure-function layer since no real file in this repo declares it yet", () => {
  const text = "// requires: token\nrest of file";
  const unmet = unmetRequirements(testFileRequirements(text), NO_HISTORY);
  assert.deepEqual(unmet, ["token"], "token is structurally false in every real job -- FULL_CAPABILITIES "
    + "in a test is the only way this requirement is ever satisfied");
});

test("#497 hasFullHistoryDeclaration: a bare `History: full` line is recognised", () => {
  assert.equal(hasFullHistoryDeclaration("Closes #1\nHistory: full\n"), true);
});

test("#497 hasFullHistoryDeclaration: absent from an ordinary body", () => {
  assert.equal(hasFullHistoryDeclaration("Closes #1\nAcceptance: npm test\n"), false);
});

test("#497 hasFullHistoryDeclaration: a MENTION mid-sentence does not count -- it must be the whole line", () => {
  assert.equal(hasFullHistoryDeclaration("This PR needs the full History: full commit graph to work."), false);
});

test("#497 jobCapabilities: history follows the body declaration; token/fleet/corpus are structurally "
  + "always false (#621: corpus joins them -- runs/ is gitignored, identical structural reason)", () => {
  assert.deepEqual(jobCapabilities("History: full"),
    { history: true, token: false, fleet: false, corpus: false });
  assert.deepEqual(jobCapabilities("Acceptance: npm test"),
    { history: false, token: false, fleet: false, corpus: false });
});

test("#510 acceptanceReport: the history fixture is REFUSED (named), not RAN, with no `History: full` "
  + "declared -- and REFUSED never fails the report on its own", () => {
  const body = `Closes #1\nAcceptance:\nnpx tsx --test ${HISTORY_FIXTURE}\nnode -e "process.exit(0)"\n`;
  const report = acceptanceReport(body, () => 0);
  assert.equal(report.ok, true);
  assert.match(report.lines[0], /^ACCEPTANCE: REFUSED/);
  assert.match(report.lines[0], /`history`/);
});

test("#497 acceptanceReport: `History: full` makes the same fixture actually RUN", () => {
  const report = acceptanceReport(`Closes #1\nAcceptance: npx tsx --test ${HISTORY_FIXTURE}\nHistory: full\n`, () => 0);
  assert.equal(report.ok, true);
  assert.match(report.lines[0], /^ACCEPTANCE: RAN/);
});

test("#497 acceptanceReport: `History: full` with a command that FAILS still fails the report -- the "
  + "declaration only changes whether the command runs, never whether its result counts", () => {
  const body = `Closes #1\nAcceptance: npx tsx --test ${HISTORY_FIXTURE}\nHistory: full\n`;
  const report = acceptanceReport(body, () => 1);
  assert.equal(report.ok, false);
});

test("#497 acceptanceReport: MUTATION TARGET -- `History: full` declared with NO command that uses it "
  + "gets a WARNING, and the warning never fails the report (\"worth a warning, not a refusal, since the "
  + "cost is only time\" -- #497's own stated boundary)", () => {
  const body = `Closes #1\nAcceptance: npx tsx --test ${REAL_FILE}\nHistory: full\n`;
  const report = acceptanceReport(body, () => 0);
  assert.equal(report.ok, true);
  assert.ok(report.lines.some((line) => line.startsWith("WARNING:") && line.includes("History: full")),
    "expected a WARNING line naming the unused declaration");
});

test("#497 acceptanceReport: no warning when `History: full` is declared and actually used", () => {
  const body = `Closes #1\nAcceptance: npx tsx --test ${HISTORY_FIXTURE}\nHistory: full\n`;
  const report = acceptanceReport(body, () => 0);
  assert.ok(report.lines.every((line) => !line.startsWith("WARNING:")), "no unused-declaration warning expected");
});

test("#497 acceptanceReport: no warning when `History: full` is simply absent", () => {
  const body = `Closes #1\nAcceptance: npx tsx --test ${REAL_FILE}\n`;
  const report = acceptanceReport(body, () => 0);
  assert.ok(report.lines.every((line) => !line.startsWith("WARNING:")));
});

test("#540 THE REAL REGRESSION -- two separate Acceptance: lines used to silently report only the first", () => {
  const body = "Acceptance: npm test\n\ntext\n\nAcceptance: npm run lint";
  assert.deepEqual(extractAcceptanceSection(body), {
    kind: "duplicate",
    occurrences: [
      { line: 1, text: "Acceptance: npm test" },
      { line: 5, text: "Acceptance: npm run lint" },
    ],
  });
});

test("#540 a single Acceptance: section is completely unaffected", () => {
  assert.deepEqual(extractAcceptanceSection("Acceptance: npm test"),
    { kind: "commands", commands: ["npm test"] });
});

test("#540 two `## Acceptance` markdown headings are ALSO caught, not just the bold/plain form", () => {
  const body = "## Acceptance\nnpm test\n\n## Acceptance\nnpm run lint";
  const section = extractAcceptanceSection(body);
  assert.equal(section.kind, "duplicate");
  assert.equal(section.occurrences.length, 2);
});

test("#540 acceptanceReport: DUPLICATE fails the job (ok: false) and names every occurrence's line and text", () => {
  const body = "Acceptance: npm test\n\ntext\n\nAcceptance: npm run lint";
  const report = acceptanceReport(body, () => 0);
  assert.equal(report.ok, false);
  assert.equal(report.lines.length, 1);
  assert.match(report.lines[0], /^ACCEPTANCE: DUPLICATE/);
  assert.match(report.lines[0], /line 1: "Acceptance: npm test"/);
  assert.match(report.lines[0], /line 5: "Acceptance: npm run lint"/);
});

test("#540 acceptanceReport: a DUPLICATE Acceptance: never runs any command from either section", () => {
  const body = "Acceptance: npm test\n\ntext\n\nAcceptance: npm run lint";
  let isRan = false;
  acceptanceReport(body, () => { isRan = true; return 0; });
  assert.ok(!isRan, "a body this parser cannot read unambiguously must never execute anything from it");
});

test("#540 MUTATION TARGET -- restoring the old single-findIndex behaviour must make the two-section "
  + "fixture pass with ok:true, which is exactly the silent regression this row exists to end", () => {
  const body = "Acceptance: npm test\n\ntext\n\nAcceptance: npm run lint";
  const lines = body.split(/\r\n|\r|\n/);
  const oldStyleHeaderIndex = lines.findIndex((line) => line.startsWith("Acceptance:"));
  assert.equal(oldStyleHeaderIndex, 0, "the old, buggy read finds only the FIRST header");
  const currentBehaviour = extractAcceptanceSection(body);
  assert.notDeepEqual(currentBehaviour, { kind: "commands", commands: ["npm test"] },
    "the fixed parser must not silently agree with the old single-header read");
});
