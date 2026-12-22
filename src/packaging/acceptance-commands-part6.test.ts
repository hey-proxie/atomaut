/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 6) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import {
  classifyCommand, acceptanceReport, unmetCommandClosureRequirements,
} from "../acceptance-commands/acceptance-report-and-closure.ts";
import { extractAcceptanceSection } from "../acceptance-commands/suite-and-checkout-commands.ts";
import {
  deriveClosureRequirements, closureRequirementMessage, unmetClosureRequirements,
} from "../acceptance-commands/command-classes-and-declarations.ts";

import {
  BOARD_STYLE_FIXTURE, FIXTURE_PROJECT, HISTORY_FIXTURE, LAUNCH_DIRECTORY, NO_TOKEN, REAL_FILE,
  SPAWNS_GH_SCRIPT, WITH_TOKEN, boardDocumentSpawnLine, fixtureProjectFiles, trackInGit,
  writeProject,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

test("#510 acceptanceReport: the history fixture is REFUSED (named), not RAN, with no `History: full` "
  + "declared -- and REFUSED never fails the report on its own", () => {
  // The runnable second command is what keeps this a test about `history` rather than about a section
  // that examined nothing -- see the EXECUTED NOTHING rule below.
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
  assert.ok(!report.lines.some((line) => line.startsWith("WARNING:")), "no unused-declaration warning expected");
});

test("#497 acceptanceReport: no warning when `History: full` is simply absent", () => {
  const body = `Closes #1\nAcceptance: npx tsx --test ${REAL_FILE}\n`;
  const report = acceptanceReport(body, () => 0);
  assert.ok(!report.lines.some((line) => line.startsWith("WARNING:")));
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
  let ran = false;
  acceptanceReport(body, () => { ran = true; return 0; });
  assert.ok(!ran, "a body this parser cannot read unambiguously must never execute anything from it");
});

test("#540 MUTATION TARGET -- restoring the old single-findIndex behaviour must make the two-section "
  + "fixture pass with ok:true, which is exactly the silent regression this row exists to end", () => {
  // Reproduces the pre-fix behaviour directly (not by re-implementing extractSection) so this test fails
  // if the real fix is ever reverted to `lines.findIndex`, without needing to touch acceptance-commands.ts.
  const body = "Acceptance: npm test\n\ntext\n\nAcceptance: npm run lint";
  const lines = body.split(/\r\n|\r|\n/);
  const oldStyleHeaderIndex = lines.findIndex((line) => /^Acceptance:/.test(line));
  assert.equal(oldStyleHeaderIndex, 0, "the old, buggy read finds only the FIRST header");
  const currentBehaviour = extractAcceptanceSection(body);
  assert.notDeepEqual(currentBehaviour, { kind: "commands", commands: ["npm test"] },
    "the fixed parser must not silently agree with the old single-header read");
});

test("#621 deriveClosureRequirements: board-document-chrome-resolver.test.ts reaches `gh` transitively, "
  + "via `resolveChromeBinary`, at the real line `board-document.ts` spawns it on", () => {
  const hits = deriveClosureRequirements(BOARD_STYLE_FIXTURE);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].requirement, "token");
  assert.equal(hits[0].file.endsWith("packages/agent-org/src/board-document.ts"), true);
  assert.equal(hits[0].line, boardDocumentSpawnLine(),
    "board-document.ts's own gh spawn inside publishToDraftRelease, located by shape (#1458)");
});

test("#621 closureRequirementMessage: the EXACT worked example from the issue, naming the hop -- "
  + "\"this test needs a token\" sends a reader to the test; naming the module that spawns `gh` sends "
  + "them to the cause", () => {
  const [hit] = deriveClosureRequirements(BOARD_STYLE_FIXTURE);
  assert.equal(closureRequirementMessage(hit),
    `board-document-chrome-resolver.test.ts requires token via resolveChromeBinary → board-document.ts:${boardDocumentSpawnLine()}`);
});

test("#621 unmetClosureRequirements: refused against a job with no token, satisfied against one that "
  + "has it", () => {
  assert.deepEqual(
    unmetClosureRequirements(BOARD_STYLE_FIXTURE, NO_TOKEN).map((u) => u.requirement),
    ["token"]);
  assert.deepEqual(unmetClosureRequirements(BOARD_STYLE_FIXTURE, WITH_TOKEN), []);
});

test("#621 unmetCommandClosureRequirements: a non-`tsx --test`, non-node-script command is never inspected", () => {
  assert.deepEqual(unmetCommandClosureRequirements("npm run lint", NO_TOKEN), []);
});

test("#2724 unmetCommandClosureRequirements: `npm run board:settle` is now inspected, naming its own `gh` "
  + "spawn -- the population `testFilesRunBy` alone could never see, because the command names no "
  + "`.test.ts` file at all", () => {
  assert.ok(existsSync(SPAWNS_GH_SCRIPT), "the fixture script itself must exist for this test to mean anything");
  const unmet = unmetCommandClosureRequirements("npm run board:settle", NO_TOKEN);
  assert.equal(unmet.length, 1, JSON.stringify(unmet));
  assert.equal(unmet[0].requirement, "token");
  assert.match(unmet[0].message, /settle-closed-rows\.ts requires token, at settle-closed-rows\.ts:\d+/);
});

test("#2724 ACCEPTANCE: classifyCommand REFUSES `npm run board:settle` for `token`, exactly as a bare "
  + "`gh ...` line is refused today -- the shape #2724 was filed to close: `classifyCommand` used to fall "
  + "through to `runnable` for this line, and the credential-less acceptance job would have executed it "
  + "for real", () => {
  const result = classifyCommand("npm run board:settle", { capabilities: NO_TOKEN });
  assert.equal(result.verdict, "refused");
  const reason = (/** @type {{reason:string}} */ (result)).reason;
  assert.match(reason, /`token`/);
  assert.match(reason, /settle-closed-rows\.ts requires token, at settle-closed-rows\.ts:\d+/);
});

test("#2724 MUTATION TARGET: the identical command RUNS once the job's capabilities carry a token -- "
  + "proving the refusal above tracked the real capability, not a hard-coded no", () => {
  const withToken = { ...NO_TOKEN, token: true };
  const result = classifyCommand("npm run board:settle", { capabilities: withToken });
  assert.equal(result.verdict, "runnable");
});

test("#2724: a chain naming the operational script anywhere is still refused (#2207's own shape, "
  + "extended to a plain npm script name)", () => {
  const result = classifyCommand("npm run lint && npm run board:settle", { capabilities: NO_TOKEN });
  assert.equal(result.verdict, "refused");
  assert.match((/** @type {{reason:string}} */ (result)).reason, /settle-closed-rows\.ts/);
});
