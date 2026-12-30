/**
 * The `Hand-run:` declaration and the pasted evidence it needs, for an Acceptance that cannot run in the job.
 */

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { acceptanceReport } from "../../acceptance-commands/acceptance-report-and-closure/body-sections-report.ts";
import { classifyCommand } from "../../acceptance-commands/acceptance-report-and-closure/command-line-checks.ts";
import { handRunDeclaration, handRunEvidence, jobCapabilities } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { handRunAcceptanceReason } from "../../acceptance-commands/suite-and-checkout-commands/checkout-tsx-and-token-refusals.ts";
import { extractAcceptanceSection } from "../../acceptance-commands/suite-and-checkout-commands/pr-body-section-reading.ts";
import { NO_CAPABILITIES, REAL_FILE, SKIP_FIXTURE, startFixtureProject, WITH_TOKEN } from "./acceptance-commands-fixture.ts";

const fixtureProject = startFixtureProject();
after(fixtureProject.restore);

/** A hand-run `gh` read of branch protection, written without the `$ ` prompt, which would make the line prose. */
const HAND_RUN_GH = "gh api repos/a11ign/a11ign/branches/main/protection --jq "
  + "'if .required_pull_request_reviews.dismiss_stale_reviews == true then \"ok\" else error(\"no\") end'";

const HAND_RUN_REASON = "whoever holds the admin credential; the acceptance job has none";

/** A pasted run: a `$ `-prefixed command and its output, read as text under a heading and never parsed as a command. */
const HAND_RUN_OUTPUT = `\`\`\`\n$ ${HAND_RUN_GH}\n"ok"\n\`\`\``;

/** The verdict for the declared hand-run, with no output pasted beneath it. */
function bareHandRunReport() {
  return acceptanceReport(acceptanceBody(HAND_RUN_GH, HAND_RUN_REASON), () => 0);
}

function acceptanceBody(command: string, declaration?: string): string {
  return `## Acceptance\n\n${declaration ? `Hand-run: ${declaration}\n\n` : ""}\`\`\`\n${command}\n\`\`\`\n`;
}

/** The verdict for the declared hand-run, with the pasted run beneath it. */
function evidencedHandRunReport() {
  return acceptanceReport(withHandRunOutput(acceptanceBody(HAND_RUN_GH, HAND_RUN_REASON)), () => 0);
}

function withHandRunOutput(body: string): string {
  return `${body}\n## Hand-run output\n\n${HAND_RUN_OUTPUT}\n`;
}

/** The verdict for a declared hand-run beside a command that really runs. */
function besideRunningCommandReport() {
  return acceptanceReport(`## Acceptance\n\nHand-run: ${HAND_RUN_REASON}\n\n\`\`\`\nnpx tsx --test ${REAL_FILE}\n${HAND_RUN_GH}\n\`\`\`\n`, () => 0);
}

test("#2099: a bare `gh` command is REFUSED for `token`, not classified runnable -- the job knows it has no "
  + "credential and the classifier now asks", () => {
  const verdict = classifyCommand(HAND_RUN_GH, { capabilities: NO_CAPABILITIES });
  assert.equal(verdict.verdict, "refused");
  assert.match(String(verdict.reason), /needs `token`/);
  assert.match(String(verdict.reason), /Hand-run:/);
});

test("#2099 CONTROL: the SAME command against a job that HAS a token is runnable -- the refusal is about this "
  + "job's credential, never about `gh` being unwelcome", () => {
  assert.deepEqual(classifyCommand(HAND_RUN_GH, { capabilities: WITH_TOKEN }), { verdict: "runnable" });
  assert.deepEqual(classifyCommand(HAND_RUN_GH), { verdict: "runnable" });
});

test("#2099 CONTROL: a command that merely CONTAINS `gh` is not a `gh` command -- the check reads the first "
  + "real token, never a substring (#1860's own lesson)", () => {
  for (const command of [
    "node packages/agent-org/src/high-water.mjs",
    "npx tsx --test packages/lab/src/packaging/gh-something.test.ts",
    "npm run lint -- --rule gh",
  ]) {
    assert.deepEqual(classifyCommand(command, { capabilities: NO_CAPABILITIES }), { verdict: "runnable" },
      `${command} is not a gh invocation`);
  }
});

test("#2099: a LEADING ENVIRONMENT ASSIGNMENT does not hide the `gh` behind it -- `firstRealToken`'s own rule, "
  + "and the token variable is the spelling an author reaches for when they know about the credential", () => {
  const verdict = classifyCommand(`${["GH_TO", "KEN"].join("")}=x ${HAND_RUN_GH}`,
    { capabilities: NO_CAPABILITIES });
  assert.equal(verdict.verdict, "refused");
  assert.match(String(verdict.reason), /needs `token`/);
});

test("#2099: the `$ `-prefixed spelling keeps its EXISTING prose verdict -- that fault is the line never having "
  + "been written as a command, it needs a different fix, and this row does not change it", () => {
  const verdict = classifyCommand(`$ ${HAND_RUN_GH}`, { capabilities: NO_CAPABILITIES });
  assert.deepEqual(verdict, { verdict: "prose", reason: 'is not a command (no executable "$")' });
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
  const report = evidencedHandRunReport();
  const joined = report.lines.join("\n");
  assert.match(joined, /ACCEPTANCE: NOT RUN/);
  assert.ok(joined.includes(HAND_RUN_REASON), `the reason is quoted, not merely counted: ${joined}`);
  assert.doesNotMatch(joined, /EXECUTED NOTHING/);
  assert.equal(report.ok, true,
    "green and loud, because the alternative is a row whose only honest acceptance makes it unmergeable");
});

test("#2099: a declared hand-run is never reported as a pass -- the report says in its own words that it verified NOTHING", () => {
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
  assert.ok(!refutation.includes(HAND_RUN_REASON), `the declaration is not quoted at it: ${refutation}`);
  assert.match(refutation, /does NOT cover this line/);
  assert.match(refutation, /move the line to `Acceptance:`/);
  assert.match(report.lines.join("\n"), /ACCEPTANCE: RAN/);
  assert.equal(report.ok, true);
});

test("#2099 CONTROL for the pair above: the SAME command under `Acceptance:` IS honoured -- the difference is "
  + "the header it sits under, never the command", () => {
  const body = withHandRunOutput(`Hand-run: ${HAND_RUN_REASON}\nAcceptance:\n${HAND_RUN_GH}\n`);
  const report = acceptanceReport(body, () => 0);
  const joined = report.lines.join("\n");
  assert.match(joined, /ACCEPTANCE: NOT RUN/, joined);
  assert.ok(joined.includes(HAND_RUN_REASON), `the declaration IS quoted here: ${joined}`);
  assert.equal(report.ok, true);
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

test("#2099: `Hand-run:` WITH NO REASON is not a declaration -- a bare flag would be the thing people add to make "
  + "a red check green, which is why `Closes: none -- <reason>` requires one too", () => {
  assert.equal(handRunDeclaration("Hand-run:"), null);
  assert.equal(handRunDeclaration("Hand-run:   "), null);
  const body = `## Acceptance\n\nHand-run:\n\n\`\`\`\n${HAND_RUN_GH}\n\`\`\`\n`;
  const section = extractAcceptanceSection(body);
  assert.deepEqual(section.kind === "commands" ? section.commands : [], [HAND_RUN_GH]);
  assert.match(String(handRunAcceptanceReason(body, "row-file")), /REFUSING to file/);
});

test("#2105: an EMPTY BOLD declaration is no declaration -- `**Hand-run: **` captured its own closing marker "
  + "as the reason, and the two readers of that body then disagreed about it", () => {
  for (const spelling of ["**Hand-run: **", "__Hand-run: ____", "**Hand-run:**", "**Hand-run:   **"]) {
    assert.equal(handRunDeclaration(spelling), null, `${spelling} declares nothing and names no one`);
  }
  assert.equal(handRunDeclaration("**Hand-run: the admin holder**"), "the admin holder");

  const empty = `## Acceptance\n\n**Hand-run: **\n\n\`\`\`\n${HAND_RUN_GH}\n\`\`\`\n`;
  assert.match(String(handRunAcceptanceReason(empty, "row-file")), /REFUSING to file/,
    "filing refuses it, because nothing was declared");
  const spawned: string[] = [];
  const report = acceptanceReport(empty, (command) => { spawned.push(command); return 0; });
  assert.equal(report.ok, false, "and the job refuses it too -- one story about one body");
  assert.deepEqual(spawned, [], "and it refused BEFORE spawning -- no credential-less `gh` call was made");
  const verdicts = report.lines.filter((line) => line.startsWith("ACCEPTANCE: "));
  assert.equal(verdicts.some((line) => line.startsWith("ACCEPTANCE: NOT RUN")), false,
    "never NOT RUN: there is no reason to name, which is why it is not a declaration");
  assert.equal(verdicts.some((line) => line.startsWith("ACCEPTANCE: REFUSED")), true);

  const declared = withHandRunOutput(
    `## Acceptance\n\n**Hand-run: ${HAND_RUN_REASON}**\n\n\`\`\`\n${HAND_RUN_GH}\n\`\`\`\n`);
  assert.equal(handRunAcceptanceReason(declared, "row-file"), null);
  const declaredSpawned: string[] = [];
  const declaredReport = acceptanceReport(declared, (command) => { declaredSpawned.push(command); return 0; });
  assert.equal(declaredReport.ok, true);
  assert.deepEqual(declaredSpawned, [],
    "a declared hand-run is not run either -- that is exactly what the declaration says");
  assert.match(declaredReport.lines.join("\n"), new RegExp(`NOT RUN.*${HAND_RUN_REASON}`));
});

test("#2099: the declaration is read BOLD-TOLERANTLY and keeps an interior emphasis -- `**Hand-run: ...**` is a "
  + "spelling these bodies reach for constantly, and #1036 is the record of it being recognised nowhere", () => {
  assert.equal(handRunDeclaration("**Hand-run: the admin holder**"), "the admin holder");
  assert.equal(handRunDeclaration("Hand-run: the **admin** holder"), "the **admin** holder");
});

test("#2099: a declaration does NOT invent a credential -- `jobCapabilities` still reports `token: false`, "
  + "because the job's environment is not a thing a body can change", () => {
  assert.equal(jobCapabilities(`Hand-run: ${HAND_RUN_REASON}`).token, false);
});

test("#2099: #2084's REAL Acceptance -- the live correct-row case -- files clean, declared or not, because its "
  + "amended command is one this job can actually run", () => {
  const real = "## Acceptance\n\n```\nnpx rstest run --config scripts/rstest/rstest.config.ts "
    + `--include ${REAL_FILE}\n\`\`\`\n\n`
    + "**What remains, run by hand and quoted into the PR body:**\n\n```\n$ " + HAND_RUN_GH + "\n```\n";
  assert.equal(handRunAcceptanceReason(real, "row-file"), null);
  assert.equal(handRunAcceptanceReason(`${real}\nHand-run: ${HAND_RUN_REASON}\n`, "row-file"), null);
});

test("#2118: a body whose Acceptance is ENTIRELY declared hand-runs and which pastes NO output is REFUSED -- "
  + "`ok: false`, and the NOTHING RAN HERE line it used to stop at is still printed beside it", () => {
  const report = bareHandRunReport();
  assert.equal(report.ok, false, report.lines.join("\n"));
  const joined = report.lines.join("\n");
  assert.match(joined, /ACCEPTANCE: NO HAND-RUN OUTPUT/);
});

test("#2118: the refusal of a bare declared hand-run still prints NOTHING RAN HERE and says it verified NOTHING", () => {
  const joined = bareHandRunReport().lines.join("\n");
  assert.match(joined, /NOTHING RAN HERE/);
  assert.match(joined, /verified NOTHING/);
});

test("#2118 CONTROL -- THE MATCHED PAIR: the SAME body carrying the pasted run is NOT refused, and the two "
  + "differ in exactly the evidence block", () => {
  const bare = acceptanceBody(HAND_RUN_GH, HAND_RUN_REASON);
  const evidenced = withHandRunOutput(bare);
  assert.equal(evidenced.replace(`\n## Hand-run output\n\n${HAND_RUN_OUTPUT}\n`, ""), bare,
    "the pair differs in the evidence block and in nothing else");

  const report = acceptanceReport(evidenced, () => 0);
  assert.equal(report.ok, true, report.lines.join("\n"));
  const joined = report.lines.join("\n");
  assert.doesNotMatch(joined, /NO HAND-RUN OUTPUT/);
  assert.match(joined, /ACCEPTANCE: NOT RUN/, "still NOT RUN: the evidence is a human's, not this job's");
  assert.match(joined, /NOTHING RAN HERE/);
  const section = extractAcceptanceSection(evidenced);
  assert.deepEqual(section.kind === "commands" ? section.commands : [], [HAND_RUN_GH]);
});

test("#2118: the refusal is FOLLOWABLE (#1116) -- it names the exact heading to add, and says in its own "
  + "words what it checked and what it did not", () => {
  const report = acceptanceReport(acceptanceBody(HAND_RUN_GH, HAND_RUN_REASON), () => 0);
  const refusal = report.lines.find((line) => line.startsWith("ACCEPTANCE: NO HAND-RUN OUTPUT"));
  assert.ok(refusal, report.lines.join("\n"));
  assert.ok(String(refusal).includes("## Hand-run output"), `names the heading: ${refusal}`);
  assert.ok(String(refusal).includes("**Hand-run output:**"), `names the other spelling too: ${refusal}`);
  assert.match(String(refusal), /WHAT THIS CHECKED: that such a section exists and is not empty/);
  assert.match(String(refusal), /WHAT IT DID NOT CHECK: whether that text is this command's output/);
  assert.match(String(refusal), /nothing here can re-run the command and compare/);
  const notRun = report.lines.find((line) => line.startsWith("ACCEPTANCE: NOT RUN"));
  assert.ok(String(notRun).includes("## Hand-run output"), `the NOT RUN line names it too: ${notRun}`);
});

test("#2118: and the FILING refusal says the cost up front -- #879's rule, which is the whole reason #2099 "
  + "moved this verdict to `row-file` in the first place", () => {
  const reason = String(handRunAcceptanceReason(acceptanceBody(HAND_RUN_GH), "row-file"));
  assert.ok(reason.includes("## Hand-run output"), `the filer is told now, not at pr-open: ${reason}`);
  assert.match(reason, /#2118/);
});

test("#2118 CONTROL, THE ONE THAT DECIDES WHETHER THIS ROW HELPED: #2084's REAL body -- the live "
  + "correct-row case -- is untouched, because something in it actually RAN", () => {
  const real = "## Acceptance\n\n```\nnpx rstest run --config scripts/rstest/rstest.config.ts "
    + `--include ${REAL_FILE}\n\`\`\`\n\n`
    + "**What remains, run by hand and quoted into the PR body:**\n\n```\n$ " + HAND_RUN_GH + "\n```\n";
  const report = acceptanceReport(real, () => 0);
  assert.equal(report.ok, true, report.lines.join("\n"));
  assert.doesNotMatch(report.lines.join("\n"), /NO HAND-RUN OUTPUT/);
});

test("#2118 CONTROL: #2084's Acceptance reduced to its hand-run half -- the shape this row DOES charge -- is "
  + "refused bare and passes once it carries its pasted run", () => {
  const handRunOnly = acceptanceBody(HAND_RUN_GH, HAND_RUN_REASON);
  assert.equal(handRunDeclaration(handRunOnly), HAND_RUN_REASON, "the declaration is read in this shape");
  assert.equal(acceptanceReport(handRunOnly, () => 0).ok, false, "bare: refused");
  const evidenced = acceptanceReport(withHandRunOutput(handRunOnly), () => 0);
  assert.equal(evidenced.ok, true, evidenced.lines.join("\n"));
  assert.match(evidenced.lines.join("\n"), new RegExp(`NOT RUN.*${HAND_RUN_REASON}`));
});

test("#2118: A PARTIAL HAND-RUN IS UNTOUCHED, both directions -- `handRun < commands.length` means something "
  + "really ran, and charging it for evidence would charge a row for a command that executed", () => {
  const body = `## Acceptance\n\nHand-run: ${HAND_RUN_REASON}\n\n\`\`\`\nnpx tsx --test ${REAL_FILE}\n${HAND_RUN_GH}\n\`\`\`\n`;
  const bare = acceptanceReport(body, () => 0);
  assert.equal(bare.ok, true, bare.lines.join("\n"));
  assert.doesNotMatch(bare.lines.join("\n"), /NO HAND-RUN OUTPUT/);
  assert.match(bare.lines.join("\n"), /ACCEPTANCE: RAN/);
  const evidenced = acceptanceReport(withHandRunOutput(body), () => 0);
  assert.deepEqual(evidenced.lines, bare.lines);
  assert.equal(evidenced.ok, true);
});

function assertHandRunBesideRefusal(label: string, text: string): void {
  const report = acceptanceReport(text, () => 0);
  assert.equal(report.ok, false, `${label}: ${report.lines.join("\n")}`);
  assert.match(report.lines.join("\n"), /EXECUTED NOTHING/, label);
  assert.doesNotMatch(report.lines.join("\n"), /NO HAND-RUN OUTPUT/, label);
}

test("#2118: a declared hand-run BESIDE AN UNDECLARED REFUSAL keeps EXECUTED NOTHING and never reports NO "
  + "HAND-RUN OUTPUT -- two different faults must not print the same word", { skip: SKIP_FIXTURE }, () => {
  const body = `## Acceptance\n\nHand-run: ${HAND_RUN_REASON}\n\n\`\`\`\n${HAND_RUN_GH}\nnpm run fleet:status\n\`\`\`\n`;
  for (const [label, text] of [["bare", body], ["evidenced", withHandRunOutput(body)]] as const) {
    assertHandRunBesideRefusal(label, text);
  }
});

test("#2118: an EMPTY FENCE under the heading is not evidence -- and the same fence with a line in it is", () => {
  assert.equal(handRunEvidence("## Hand-run output\n\n```\n```\n"), null);
  assert.ok(handRunEvidence("## Hand-run output\n\n```\nok\n```\n"));
});

test("#2118: the TEMPLATE'S OWN HTML COMMENT is not evidence -- every author leaves it in place, so counting "
  + "it would make the heading the evidence for itself", () => {
  assert.equal(handRunEvidence("## Hand-run output\n\n<!-- paste what you ran and what it printed -->\n"), null);
  assert.ok(handRunEvidence("## Hand-run output\n\n<!-- paste it here -->\n\"ok\"\n"));
});

test("#2118: the heading ALONE is not evidence, and neither is its own title text (#506's rule, which this "
  + "parser has already paid for once)", () => {
  assert.equal(handRunEvidence("## Hand-run output\n"), null);
  assert.equal(handRunEvidence("## Hand-run output -- 2026-09-23, by the admin holder\n"), null,
    "a heading's trailing text names the section; it is not somebody's pasted run");
  assert.ok(handRunEvidence("## Hand-run output -- 2026-09-23\n\n\"ok\"\n"));
});

test("#2118: the BOLD/PLAIN spelling is accepted with its content inline -- #1036's rule, that an "
  + "unrecognised spelling produces a refusal about something the author did not do", () => {
  assert.equal(handRunEvidence('**Hand-run output:** "ok"'), '"ok"');
  assert.equal(handRunEvidence("Hand-run output:\n\"ok\"\n"), '"ok"');
  assert.equal(handRunEvidence("## Hand run output\n\n\"ok\"\n"), null,
    "a different heading is a different section; this check is not satisfied by any heading");
});

test("#2118: the section ENDS at the next heading -- text under a later section is not this one's evidence, "
  + "and the same text under the right heading is", () => {
  assert.equal(handRunEvidence("## Hand-run output\n\n## Notes\n\n\"ok\"\n"), null);
  assert.ok(handRunEvidence("## Notes\n\n## Hand-run output\n\n\"ok\"\n"));
});

test("#2118: EVERY heading, never the first -- the explicit decision this file's header comment demands, and "
  + "it lands on #527's side rather than #540's", () => {
  const two = "## Hand-run output\n\n```\n```\n\n## Hand-run output\n\n\"ok\"\n";
  assert.ok(handRunEvidence(two), "the second section is read");
  const both = String(handRunEvidence("## Hand-run output\n\n\"first\"\n\n## Hand-run output\n\n\"second\"\n"));
  assert.ok(both.includes('"first"') && both.includes('"second"'), both);
  assert.ok(both.indexOf('"first"') < both.indexOf('"second"'), both);
});

test("#2118: a bare `**Hand-run output:**` line ENDS an in-progress Acceptance block rather than becoming one "
  + "more command -- #438's stop rule, and #1036's measured failure on exactly this shape", () => {
  const body = `Acceptance:\nnpx tsx --test ${REAL_FILE}\n**Hand-run output:** "ok"\n`;
  const section = extractAcceptanceSection(body);
  assert.deepEqual(section.kind === "commands" ? section.commands : [], [`npx tsx --test ${REAL_FILE}`],
    "the evidence header is not in the command list");
  assert.equal(handRunEvidence(body), '"ok"');
});

test("#2118: no such section at all is `null`, and that is the state this row was filed about -- declared, "
  + "pasted nothing", () => {
  assert.equal(handRunEvidence(acceptanceBody(HAND_RUN_GH, HAND_RUN_REASON)), null);
  assert.equal(handRunEvidence(""), null);
  assert.equal(handRunEvidence(null), null);
  const body = acceptanceBody(HAND_RUN_GH, HAND_RUN_REASON);
  assert.ok(handRunEvidence(withHandRunOutput(body)));
});

test("#2118: the evidence is NOT overridable through `deps` -- it is the field that decides whether a "
  + "positive claim about a human's work is believed", () => {
  const report = acceptanceReport(acceptanceBody(HAND_RUN_GH, HAND_RUN_REASON), () => 0,
    { handRunEvidence: "\"ok\"" } as never);
  assert.equal(report.ok, false, report.lines.join("\n"));
  assert.match(report.lines.join("\n"), /NO HAND-RUN OUTPUT/);
});
