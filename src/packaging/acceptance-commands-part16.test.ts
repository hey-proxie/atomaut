/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 16) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import {
  classifyCommand, acceptanceReport,
} from "../acceptance-commands/acceptance-report-and-closure.ts";
import {
  extractAcceptanceSection, handRunAcceptanceReason,
} from "../acceptance-commands/suite-and-checkout-commands.ts";

import {
  FIXTURE_PROJECT, HAND_RUN_GH, HAND_RUN_REASON, LAUNCH_DIRECTORY, NO_CAPABILITIES, REAL_FILE,
  SKIP_FIXTURE, acceptanceBody, besideRunningCommandReport, evidencedHandRunReport,
  fixtureProjectFiles, trackInGit, withHandRunOutput, writeProject,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

test("#2099: a LEADING ENVIRONMENT ASSIGNMENT does not hide the `gh` behind it -- `firstRealToken`'s own rule, "
  + "and the token variable is the spelling an author reaches for when they know about the credential", () => {
  // SPELT IN PIECES, for the reason this file's own subject enforces: `CLOSURE_REQUIREMENT_PATTERNS`
  // charges any file whose text carries the variable's name with requiring `token`, so writing it whole
  // here would make THIS file undeclarable and refuse the Acceptance command that runs it. Measured: it
  // did, and took four other tests red with it.
  const verdict = classifyCommand(`${["GH_TO", "KEN"].join("")}=x ${HAND_RUN_GH}`,
    { capabilities: NO_CAPABILITIES });
  assert.equal(verdict.verdict, "refused");
  assert.match(String(verdict.reason), /needs `token`/);
});

test("#2099: the `$ `-prefixed spelling keeps its EXISTING prose verdict -- that fault is the line never having "
  + "been written as a command, it needs a different fix, and this row does not change it", () => {
  const verdict = classifyCommand(`$ ${HAND_RUN_GH}`, { capabilities: NO_CAPABILITIES });
  assert.deepEqual(verdict, { verdict: "prose", reason: 'is not a command (no executable "$")' });
  // ... and at pr-open it still reaches EXECUTED NOTHING, which is correct: nothing verified anything.
  const report = acceptanceReport(acceptanceBody(`$ ${HAND_RUN_GH}`), () => 0);
  assert.equal(report.ok, false);
  assert.ok(report.lines.some((line) => line.includes("EXECUTED NOTHING")), report.lines.join("\n"));
});

test("#2099: an UNDECLARED `gh` Acceptance is refused AT FILING, quoting the command, in the wording pr-open "
  + "would later use -- #879's cost, paid at the moment the filer still has the context", () => {
  const reason = String(handRunAcceptanceReason(acceptanceBody(HAND_RUN_GH), "row-file"));
  assert.match(reason, /^row-file: REFUSING to file --/);
  assert.ok(reason.includes(HAND_RUN_GH), `the refusal quotes the command: ${reason}`);
  assert.match(reason, /Hand-run: <who runs it and why>/);
  assert.match(reason, /pr-open/);
});

test("#2099: a DECLARED hand-run Acceptance files clean -- the ruling is DECLARE, not refuse, because a blanket "
  + "refusal refuses a CORRECT row", () => {
  assert.equal(handRunAcceptanceReason(acceptanceBody(HAND_RUN_GH, HAND_RUN_REASON), "row-file"), null);
});

test("#2099: a declared hand-run reports NOT RUN NAMING THE DECLARATION -- never a pass, and never "
  + "EXECUTED NOTHING", () => {
  // #2118 AMENDED THE BODY, NOT THE CLAIM: this row's subject is still the NOT RUN line and its reason,
  // and the pasted output is now what keeps the report green (see the `NO HAND-RUN OUTPUT` tests below).
  // The `ok: true` assertion at the end of this test is the thing #2118 changed the precondition for --
  // it was true of the bare body when this test was written, and is true of an EVIDENCED one now.
  const report = evidencedHandRunReport();
  const joined = report.lines.join("\n");
  assert.match(joined, /ACCEPTANCE: NOT RUN/);
  assert.ok(joined.includes(HAND_RUN_REASON), `the reason is quoted, not merely counted: ${joined}`);
  assert.doesNotMatch(joined, /EXECUTED NOTHING/);
  assert.equal(report.ok, true,
    "green and loud, because the alternative is a row whose only honest acceptance makes it unmergeable");
});

test("#2099: a declared hand-run is never reported as a pass -- the report says in its own words that it verified NOTHING", () => {
  // NEVER A PASS: the report says in its own words that it verified nothing.
  const joined = evidencedHandRunReport().lines.join("\n");
  assert.doesNotMatch(joined, /-> pass/);
  assert.match(joined, /verified NOTHING/);
});

test("#2099 CONTROL: the SAME body without the declaration is the failure this row starts from -- REFUSED for "
  + "`token`, then EXECUTED NOTHING, `ok: false`", () => {
  const report = acceptanceReport(acceptanceBody(HAND_RUN_GH), () => 0);
  assert.equal(report.ok, false);
  const joined = report.lines.join("\n");
  assert.match(joined, /ACCEPTANCE: REFUSED/);
  assert.match(joined, /needs `token`/);
  assert.match(joined, /EXECUTED NOTHING/);
});

test("#2099: the declaration silences EXECUTED NOTHING only when EVERY command is a declared hand-run -- a fleet "
  + "refusal beside it keeps the section red, or the declaration becomes the line people add to turn a check "
  + "green", { skip: SKIP_FIXTURE }, () => {
  const body = `## Acceptance\n\nHand-run: ${HAND_RUN_REASON}\n\n\`\`\`\n${HAND_RUN_GH}\nnpm run fleet:status\n\`\`\`\n`;
  const report = acceptanceReport(body, () => 0);
  const joined = report.lines.join("\n");
  assert.match(joined, /ACCEPTANCE: NOT RUN/, "the gh line is still reported as the declaration says");
  assert.match(joined, /reaches the fleet/, "the fleet line is still refused on its own facts");
  assert.match(joined, /EXECUTED NOTHING/, "and the section still executed nothing");
  assert.equal(report.ok, false);
});

test("#2099: a declared hand-run BESIDE a command that really runs reports both -- a partial answer is what "
  + "#2084's amended Acceptance actually is", () => {
  const joined = besideRunningCommandReport().lines.join("\n");
  assert.match(joined, /ACCEPTANCE: RAN/);
  assert.match(joined, /ACCEPTANCE: NOT RUN/);
});

test("#2099: a declared hand-run BESIDE a command that really runs does not claim the section executed nothing", () => {
  const report = besideRunningCommandReport();
  const joined = report.lines.join("\n");
  assert.doesNotMatch(joined, /EXECUTED NOTHING|NOTHING RAN HERE/);
  assert.equal(report.ok, true);
});

/**
 * REVIEWER-2'S BLOCKER ON #2105, and it is a scope fault rather than a wiring one: `handRun` is read once
 * from the whole body and handed to BOTH sections, so `runOneCommand` honouring it without asking which
 * section it was in let one line convert an unrelated `Refutation:` `gh` command into
 * `NOT RUN ... declared hand-run` -- a POSITIVE claim that a human ran something, attributed to a filer
 * who was never asked about that command. `handRunAcceptanceReason` reads `extractAcceptanceSection`
 * alone, so the declaration only ever spoke for the Acceptance commands.
 *
 * THE MATCHED PAIR IS THE POINT: the same command string, in the same body, under the two headers --
 * honoured under `Acceptance:`, refused for `token` under `Refutation:`.
 */
test("#2099: a `Refutation:` `gh` line does NOT inherit the Acceptance's `Hand-run:` declaration -- it keeps "
  + "its own REFUSED-for-`token` verdict, and nothing claims a human ran it", () => {
  const body = `Hand-run: ${HAND_RUN_REASON}\n`
    + `Acceptance:\nnpx tsx --test ${REAL_FILE}\n`
    + `Refutation:\n${HAND_RUN_GH}\n`;
  const report = acceptanceReport(body, () => 0);
  const refutation = report.lines.filter((line) => line.startsWith("REFUTATION:")).join("\n");
  assert.match(refutation, /REFUTATION: REFUSED/, `the refutation keeps its own verdict: ${refutation}`);
  assert.match(refutation, /needs `token`/);
  assert.doesNotMatch(refutation, /REFUTATION: NOT RUN/);
  // NOT MERELY THE WORD: the reason a reader acts on must not name a declaration nobody made about this
  // command, which is the whole content of the fault.
  assert.ok(!refutation.includes(HAND_RUN_REASON), `the declaration is not quoted at it: ${refutation}`);
  // AND THE REMEDY IS FOLLOWABLE HERE (#1116): the message must not send the author to add a `Hand-run:`
  // line that this section will ignore -- it says so, and names what does work instead.
  assert.match(refutation, /does NOT cover this line/);
  assert.match(refutation, /move the line to `Acceptance:`/);
  // The Acceptance half is untouched by the scoping -- it ran, so the section is a real answer.
  assert.match(report.lines.join("\n"), /ACCEPTANCE: RAN/);
  assert.equal(report.ok, true);
});

test("#2099 CONTROL for the pair above: the SAME command under `Acceptance:` IS honoured -- the difference is "
  + "the header it sits under, never the command", () => {
  // #2118: the body carries its pasted run, which is what keeps this half green now; the pair's subject
  // is unchanged -- which HEADER the command sits under, never whether it was evidenced.
  const body = withHandRunOutput(`Hand-run: ${HAND_RUN_REASON}\nAcceptance:\n${HAND_RUN_GH}\n`);
  const report = acceptanceReport(body, () => 0);
  const joined = report.lines.join("\n");
  assert.match(joined, /ACCEPTANCE: NOT RUN/, joined);
  assert.ok(joined.includes(HAND_RUN_REASON), `the declaration IS quoted here: ${joined}`);
  assert.equal(report.ok, true);
  // The other half of the same pair: UNDECLARED under `Acceptance:`, the remedy offered IS the
  // declaration, because there it really works.
  const undeclared = acceptanceReport(`Acceptance:\n${HAND_RUN_GH}\n`, () => 0).lines.join("\n");
  assert.match(undeclared, /ACCEPTANCE: REFUSED/);
  assert.match(undeclared, /Run it by hand and declare it/);
  assert.doesNotMatch(undeclared, /does NOT cover this line/);
});

test("#2099: the `Hand-run:` line is a DECLARATION wherever it lands, never a command -- #1036's measured "
  + "failure on `History: full`, which was taken as a command and terminated the scan before the real one", () => {
  const inside = `## Acceptance\n\nHand-run: ${HAND_RUN_REASON}\n\n\`\`\`\nnpx tsx --test ${REAL_FILE}\n\`\`\`\n`;
  const section = extractAcceptanceSection(inside);
  assert.equal(section.kind, "commands");
  assert.deepEqual(section.kind === "commands" ? section.commands : [], [`npx tsx --test ${REAL_FILE}`],
    "the declaration is not in the command list, and the real command below it still is");
});
