/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 17) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { acceptanceReport } from "../acceptance-commands/acceptance-report-and-closure.ts";
import {
  extractAcceptanceSection, handRunAcceptanceReason,
} from "../acceptance-commands/suite-and-checkout-commands.ts";
import {
  jobCapabilities, handRunDeclaration,
} from "../acceptance-commands/command-classes-and-declarations.ts";

import {
  FIXTURE_PROJECT, HAND_RUN_GH, HAND_RUN_OUTPUT, HAND_RUN_REASON, LAUNCH_DIRECTORY, REAL_FILE,
  acceptanceBody, bareHandRunReport, fixtureProjectFiles, trackInGit, withHandRunOutput,
  writeProject,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

test("#2099: `Hand-run:` WITH NO REASON is not a declaration -- a bare flag would be the thing people add to make "
  + "a red check green, which is why `Closes: none -- <reason>` requires one too", () => {
  assert.equal(handRunDeclaration("Hand-run:"), null);
  assert.equal(handRunDeclaration("Hand-run:   "), null);
  // ... and it is still not taken as a command (the near-miss rule, #1036): the row gets ONE refusal, and
  // it is the one that names the actual problem.
  const body = `## Acceptance\n\nHand-run:\n\n\`\`\`\n${HAND_RUN_GH}\n\`\`\`\n`;
  const section = extractAcceptanceSection(body);
  assert.deepEqual(section.kind === "commands" ? section.commands : [], [HAND_RUN_GH]);
  assert.match(String(handRunAcceptanceReason(body, "row-file")), /REFUSING to file/);
});

test("#2105: an EMPTY BOLD declaration is no declaration -- `**Hand-run: **` captured its own closing marker "
  + "as the reason, and the two readers of that body then disagreed about it", () => {
  // reviewer's blocker on #2105, and the bare spellings above are NOT its control: those never match the
  // pattern at all, while these DO -- the capture takes the closing `**` and the trailing-marker strip
  // empties it, so the emptiness has to be tested after normalization rather than inferred from the match.
  for (const spelling of ["**Hand-run: **", "__Hand-run: ____", "**Hand-run:**", "**Hand-run:   **"]) {
    assert.equal(handRunDeclaration(spelling), null, `${spelling} declares nothing and names no one`);
  }
  // THE CONTROL THAT MUST STILL PASS, differing from the first spelling above in exactly the reason:
  // the fix must not cost the bold-wrapped declaration the row actually ships.
  assert.equal(handRunDeclaration("**Hand-run: the admin holder**"), "the admin holder");

  // AND THE PROPERTY THAT BROKE IS THE TWO READERS AGREEING, not either verdict alone. Before the fix
  // `handRunAcceptanceReason` asked `!== null` and filed this body CLEAN while `acceptanceReport` read
  // the same `""` for truthiness and returned `ok: false` -- the row passed the filing gate that exists
  // to catch it early and failed the job that costs a rewrite, the exact #879 sequence #2099 ends.
  const empty = `## Acceptance\n\n**Hand-run: **\n\n\`\`\`\n${HAND_RUN_GH}\n\`\`\`\n`;
  assert.match(String(handRunAcceptanceReason(empty, "row-file")), /REFUSING to file/,
    "filing refuses it, because nothing was declared");
  // The runner RECORDS rather than returning a bare 0: a refusal that spawned the `gh` anyway would
  // report the same verdict while having made the live call the whole capability gate exists to prevent.
  const spawned: string[] = [];
  const report = acceptanceReport(empty, (cmd) => { spawned.push(cmd); return 0; });
  assert.equal(report.ok, false, "and the job refuses it too -- one story about one body");
  assert.deepEqual(spawned, [], "and it refused BEFORE spawning -- no credential-less `gh` call was made");
  // THE VERDICT IS THE LINE'S OWN PREFIX, NEVER A SUBSTRING OF THE REPORT. A `doesNotMatch(/NOT RUN/)`
  // over the joined lines fails here on the REFUSAL'S OWN REMEDY -- which offers "a `Hand-run:` line
  // makes this line report `NOT RUN` naming your reason" -- so it would read a correct refusal as the
  // bug. That is the same false read reviewer-2's blocker produced one round earlier in this file, and
  // it is worth the extra line: what is being asserted is which verdict this command GOT, and only the
  // prefix says that.
  const verdicts = report.lines.filter((line) => line.startsWith("ACCEPTANCE: "));
  assert.equal(verdicts.some((line) => line.startsWith("ACCEPTANCE: NOT RUN")), false,
    "never NOT RUN: there is no reason to name, which is why it is not a declaration");
  assert.equal(verdicts.some((line) => line.startsWith("ACCEPTANCE: REFUSED")), true);

  // ... and the declared twin, differing in exactly the reason inside the same bold wrapper, is honoured
  // by BOTH readers -- the positive control for the emptiness assertions above.
  // #2118: with its pasted run, because the bare form is now refused for the evidence rather than for the
  // declaration -- and this pair is about the DECLARATION being read, so the other refusal must be out of
  // the way for the assertion below to be about what it says it is about.
  const declared = withHandRunOutput(
    `## Acceptance\n\n**Hand-run: ${HAND_RUN_REASON}**\n\n\`\`\`\n${HAND_RUN_GH}\n\`\`\`\n`);
  assert.equal(handRunAcceptanceReason(declared, "row-file"), null);
  const declaredSpawned: string[] = [];
  const declaredReport = acceptanceReport(declared, (cmd) => { declaredSpawned.push(cmd); return 0; });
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
  // The row as it stands at 2026-09-23: an rstest command the job runs, plus the `$ `-prefixed hand-run
  // read named as what remains. A blanket refusal of every `gh` Acceptance would have broken this row.
  //
  // #2221: THE FILE IS NOT #2084's ANY MORE, AND THAT IS THE FINDING. That row named
  // `branch-protection.test.ts`, which declares `// requires: token`; the capability gate never read a
  // named `rstest --include` command, so a row this job could not honestly run read as one it could. The
  // gate reads it now and refuses it, so this control uses a file that needs nothing -- the point of the
  // control is the hand-run split, not which test the command names.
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
  // THE TRUE STATEMENT STAYS. `NOTHING RAN HERE` is a fact about this job regardless of the evidence, and
  // dropping it on the refusal path would trade one honest line for another instead of adding one.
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
  // AND THE ACCEPTANCE SECTION ITSELF IS UNTOUCHED BY THE NEW HEADING -- the evidence block must not
  // become a command, or the check would change what it is checking.
  const section = extractAcceptanceSection(evidenced);
  assert.deepEqual(section.kind === "commands" ? section.commands : [], [HAND_RUN_GH]);
});

test("#2118: the refusal is FOLLOWABLE (#1116) -- it names the exact heading to add, and says in its own "
  + "words what it checked and what it did not", () => {
  const report = acceptanceReport(acceptanceBody(HAND_RUN_GH, HAND_RUN_REASON), () => 0);
  const refusal = report.lines.find((line) => line.startsWith("ACCEPTANCE: NO HAND-RUN OUTPUT"));
  assert.ok(refusal, report.lines.join("\n"));
  // THE HEADING BY NAME, not "add a section": the author must not have to guess the spelling the parser
  // accepts, which is the whole of #1116's rule.
  assert.ok(String(refusal).includes("## Hand-run output"), `names the heading: ${refusal}`);
  assert.ok(String(refusal).includes("**Hand-run output:**"), `names the other spelling too: ${refusal}`);
  // AND IT DOES NOT OVERSTATE ITSELF. #2118's own instruction: "do not ship the stronger-sounding message
  // for the weaker check". This asserts the message names the limit, not merely that a refusal occurred.
  assert.match(String(refusal), /WHAT THIS CHECKED: that such a section exists and is not empty/);
  assert.match(String(refusal), /WHAT IT DID NOT CHECK: whether that text is this command's output/);
  assert.match(String(refusal), /nothing here can re-run the command and compare/);
  // The `NOT RUN` line the author meets FIRST carries the same remedy -- a reader who acts on the first
  // line they understand must not be sent anywhere else.
  const notRun = report.lines.find((line) => line.startsWith("ACCEPTANCE: NOT RUN"));
  assert.ok(String(notRun).includes("## Hand-run output"), `the NOT RUN line names it too: ${notRun}`);
});

test("#2118: and the FILING refusal says the cost up front -- #879's rule, which is the whole reason #2099 "
  + "moved this verdict to `row-file` in the first place", () => {
  const reason = String(handRunAcceptanceReason(acceptanceBody(HAND_RUN_GH), "row-file"));
  assert.ok(reason.includes("## Hand-run output"), `the filer is told now, not at pr-open: ${reason}`);
  assert.match(reason, /#2118/);
});
