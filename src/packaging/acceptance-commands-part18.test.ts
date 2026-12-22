/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 18) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import {
  classifyCommand, acceptanceReport, unmetCommandClosureRequirements,
} from "../acceptance-commands/acceptance-report-and-closure.ts";
import { extractAcceptanceSection } from "../acceptance-commands/suite-and-checkout-commands.ts";
import {
  handRunDeclaration, handRunEvidence,
} from "../acceptance-commands/command-classes-and-declarations.ts";

import {
  CORPUS_FILE, FIXTURE_PROJECT, HAND_RUN_GH, HAND_RUN_REASON, LAUNCH_DIRECTORY, NO_CAPABILITIES,
  REAL_FILE, SKIP_FIXTURE, acceptanceBody, fixtureProjectFiles, trackInGit, withHandRunOutput,
  writeProject,
} from "./acceptance-commands.test.support-1.ts";
import { NAMING_SPELLINGS } from "./acceptance-commands.test.support-2.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

test("#2118 CONTROL, THE ONE THAT DECIDES WHETHER THIS ROW HELPED: #2084's REAL body -- the live "
  + "correct-row case -- is untouched, because something in it actually RAN", () => {
  // The row as it stands at 2026-09-23, copied in #2099's own test above: an rstest command the job runs,
  // plus a `$ `-prefixed hand-run read named as what remains. `handRun < commands.length` here -- in fact
  // `handRun === 0` -- so this row never reaches the new refusal at all, which is the point: #2118 must
  // not charge a row whose Acceptance this job can execute.
  //
  // #2221: THE FILE IS NOT #2084's ANY MORE, AND THAT IS THE FINDING. That row named
  // `branch-protection.test.ts`, which declares `// requires: token`; the capability gate never read a
  // named `rstest --include` command, so a row this job could not honestly run read as one it could. The
  // gate reads it now and refuses it, so this control uses a file that needs nothing -- the point of the
  // control is the hand-run split, not which test the command names.
  const real = "## Acceptance\n\n```\nnpx rstest run --config scripts/rstest/rstest.config.ts "
    + `--include ${REAL_FILE}\n\`\`\`\n\n`
    + "**What remains, run by hand and quoted into the PR body:**\n\n```\n$ " + HAND_RUN_GH + "\n```\n";
  const report = acceptanceReport(real, () => 0);
  assert.equal(report.ok, true, report.lines.join("\n"));
  assert.doesNotMatch(report.lines.join("\n"), /NO HAND-RUN OUTPUT/);
});

test("#2118 CONTROL: #2084's Acceptance reduced to its hand-run half -- the shape this row DOES charge -- is "
  + "refused bare and passes once it carries its pasted run", () => {
  // The same row, had its amendment not found a command the job can run: a `gh` read of branch protection
  // and nothing else. THIS is the body #2118 is about, and the pair below is the proof that the ruling
  // leaves it mergeable rather than stranding it -- #2099's own trade, kept.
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
  // THE OTHER DIRECTION, which is what "pinned in both directions" has to mean here: adding the evidence
  // changes NOTHING about a partial section. If it did, the section's verdict would depend on a field that
  // is not supposed to speak for it, and the next reader could not tell which fact produced the green.
  const evidenced = acceptanceReport(withHandRunOutput(body), () => 0);
  assert.deepEqual(evidenced.lines, bare.lines);
  assert.equal(evidenced.ok, true);
});

test("#2118: a declared hand-run BESIDE AN UNDECLARED REFUSAL keeps EXECUTED NOTHING and never reports NO "
  + "HAND-RUN OUTPUT -- two different faults must not print the same word", { skip: SKIP_FIXTURE }, () => {
  // `ran === 0` but `handRun < commands.length`: the fleet line was refused on its own facts and nobody
  // declared it. The fault is that the section declares nothing this job can run, which is EXECUTED
  // NOTHING's subject; the evidence rule has no business speaking here, and pasting a run does not help.
  const body = `## Acceptance\n\nHand-run: ${HAND_RUN_REASON}\n\n\`\`\`\n${HAND_RUN_GH}\nnpm run fleet:status\n\`\`\`\n`;
  for (const [label, text] of [["bare", body], ["evidenced", withHandRunOutput(body)]] as const) {
    const report = acceptanceReport(text, () => 0);
    assert.equal(report.ok, false, `${label}: ${report.lines.join("\n")}`);
    assert.match(report.lines.join("\n"), /EXECUTED NOTHING/, label);
    assert.doesNotMatch(report.lines.join("\n"), /NO HAND-RUN OUTPUT/, label);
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
  // ... and the near-miss that is NOT this field reads as absent rather than as empty evidence.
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
  // Two pasted runs are two pasted runs: unlike a second `Acceptance:`, there is no "which one did you
  // mean" to guess at, so reading both guesses at nothing. An empty FIRST section followed by a real
  // second one is the case that decides it -- `findIndex` would have read this body as unevidenced.
  const two = "## Hand-run output\n\n```\n```\n\n## Hand-run output\n\n\"ok\"\n";
  assert.ok(handRunEvidence(two), "the second section is read");
  const both = String(handRunEvidence("## Hand-run output\n\n\"first\"\n\n## Hand-run output\n\n\"second\"\n"));
  // BOTH, IN BODY ORDER -- asserted as an ordering rather than as an exact string, because the blank
  // lines between them are the author's own formatting and pinning them would make this test about
  // whitespace instead of about which sections were read.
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
  assert.ok(handRunEvidence(withHandRunOutput(acceptanceBody(HAND_RUN_GH, HAND_RUN_REASON))));
});

test("#2118: the evidence is NOT overridable through `deps` -- it is the field that decides whether a "
  + "positive claim about a human's work is believed", () => {
  // `capabilities` is overridable (a test exercises a job it is not running in); this is not, for the
  // sharper version of #2099's own reason: a caller able to supply it could report a run as evidenced by
  // text that is in no body at all.
  const report = acceptanceReport(acceptanceBody(HAND_RUN_GH, HAND_RUN_REASON), () => 0,
    { handRunEvidence: "\"ok\"" } as never);
  assert.equal(report.ok, false, report.lines.join("\n"));
  assert.match(report.lines.join("\n"), /NO HAND-RUN OUTPUT/);
});

test("#2221 THE CONTROL THIS ROW EXISTS FOR: a corpus-requiring file is REFUSED in every spelling that "
  + "names it, with a message naming the FILE and the REQUIREMENT -- not merely a non-empty list", () => {
  assert.equal(unmetCommandClosureRequirements("npm test", NO_CAPABILITIES).length, 1,
    "positive control: the suite spelling already refuses on `corpus` -- the population is not empty");
  for (const [spelling, command] of Object.entries(NAMING_SPELLINGS)) {
    const unmet = unmetCommandClosureRequirements(command(CORPUS_FILE), NO_CAPABILITIES);
    assert.equal(unmet.length, 1, `${spelling}: expected one refusal, got ${JSON.stringify(unmet)}`);
    assert.equal(unmet[0].requirement, "corpus", spelling);
    assert.match(unmet[0].message, /^reads-corpus\.test\.ts requires corpus via /, spelling);
    const verdict = classifyCommand(command(CORPUS_FILE), { capabilities: NO_CAPABILITIES });
    assert.equal(verdict.verdict, "refused", spelling);
    assert.match(String((verdict as { reason?: string }).reason),
      /needs `corpus`, which this job does not have -- reads-corpus\.test\.ts requires corpus/,
      spelling);
  }
});
