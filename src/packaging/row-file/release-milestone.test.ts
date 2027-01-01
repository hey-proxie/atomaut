/**
 * Tests for the release a filing declares: a milestone, `out-of-release`, or a row that is not a commit, and the labels and milestone each one implies.
 * The acceptance parser charges this file with the import closure of `row-file.ts`, which spawns `gh`, so every dependency a test calls is injected and no test lets a real spawn happen.
 */
import "./declared-project.test.support.ts";

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { present } from "../../lib/present.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { OUT_OF_RELEASE_LABEL as OUT_OF_RELEASE, OUT_OF_RELEASE_MILESTONE } from "../../project/project-vocabulary.ts";
import { inBuildReason } from "../../row-claim/held-row/own-pr-health-rule.ts";
import { lookupHeldRows } from "../../row-claim/held-row/own-pr-health-rule/held-row-facts.ts";
import { fileRefusalReason } from "../../row-file/issue-body-and-region-checks.ts";
import { appendFiledBy } from "../../row-file/issue-body-and-region-checks/filing-arguments.ts";
import { unrecognisedRegionWarning } from "../../row-file/issue-body-and-region-checks/filing-warnings.ts";
import { regionRefusalReason } from "../../row-file/issue-body-and-region-checks/region-repository-refusals.ts";
import { labelValuesFromArgv } from "../../row-file/title-kind-and-label-refusals/label-arguments.ts";
import { declaresRelease, labelsOutOfRelease, milestoneRefusal, outOfReleaseArgv } from "../../row-file/title-kind-and-label-refusals/release-declaration.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import { dependenciesOf, fakeWorld, HELD_BODY, heldRow } from "../row-claim-own-pr-health-rule/own-pr-health-fixture.ts";
import { afterRun, COMPLETE_BODY, FILER, fileWatching, fileWith, READ_BACK_OUT_OF_RELEASE, RELEASE } from "./row-file-fixture.ts";

afterEach(() => forgetActivation());


test("#1011: neither a milestone nor `out-of-release` is REFUSED, and nothing is filed", () => {
  const { code, created } = fileWith(
    ["--title", "a real row", "--body", COMPLETE_BODY, "--session=worker-contracts"]);
  assert.equal(code, 1);
  assert.equal(created, null,
    "the refusal must come BEFORE `gh issue create`, or it leaves a row the board then trips over");
});

test("#1011: the refusal names BOTH doors and the milestones that actually exist", () => {
  const message = milestoneRefusal(["CI reset", "Road to version one"]);
  assert.match(message, /--milestone <one of "CI reset", "Road to version one">/,
    "a hard-coded list is a second copy of something GitHub holds; this is the live one");
  assert.match(message, /--label out-of-release/);
  assert.match(message, /nothing was sent to GitHub/);
});

test("#1011 FOLLOWABILITY: filing again with the refusal's OWN suggestion passes", () => {
  const suggested = /--milestone <one of "([^"]+)"/.exec(milestoneRefusal(["CI reset", "Road to version one"]));
  assert.ok(suggested, "the refusal must name a milestone a reader can copy");
  const { code, created } = fileWith(["--title", "a real row", "--body", COMPLETE_BODY,
    "--session=worker-contracts", "--milestone", suggested[1]]);
  assert.equal(code, 0, "obeying the refusal must file the row");
  assert.ok((created as unknown as string[]).includes(suggested[1]));
});

test("#1011: `--label out-of-release` with no milestone is ALLOWED -- the deliberate escape", () => {
  const { code } = fileWith(["--title", "a real row", "--body", COMPLETE_BODY,
    "--session=worker-contracts", "--label", "out-of-release"],
  { ...READ_BACK_OUT_OF_RELEASE,
    run: afterRun(appendFiledBy(COMPLETE_BODY, "worker-contracts"), OUT_OF_RELEASE_MILESTONE) });
  assert.equal(code, 0);
});

test("#1011: a milestone GITHUB DID NOT APPLY is named by the read-back -- the #1003 half", () => {
  const { code } = fileWith(["--title", "a real row", "--body", COMPLETE_BODY,
    "--session=worker-contracts", ...RELEASE],
  { run: afterRun(appendFiledBy(COMPLETE_BODY, "worker-contracts"), "") });
  assert.equal(code, 2, "FILED but unverified is exit 2, never success");
});

test("#1011: a failed milestone LOOKUP does not turn the refusal into a pass", () => {
  const { code, created } = fileWith(
    ["--title", "a real row", "--body", COMPLETE_BODY, "--session=worker-contracts"],
    { milestones: () => null });
  assert.equal(code, 1);
  assert.equal(created, null);
  const unreadable = milestoneRefusal(null);
  assert.match(unreadable, /gh api repos\/.+\/milestones/, "when it cannot name them it names how to ask");
  assert.doesNotMatch(unreadable, /<one of .*could not be read/);
  assert.match(unreadable, /--milestone <a milestone>/);
});

test("#1011: nothing INFERS a milestone -- labels, a parent and a Region do not decide a release", () => {
  const { code } = fileWith(["--title", "a real row", "--body", COMPLETE_BODY,
    "--session=worker-contracts", "--label", "ready", "--parent", "908"]);
  assert.equal(code, 1, "a row rich in signals is still refused -- none of them names a release");
});

const rowWith = (region: string) =>
  `## What it is\nx\n\n## Region\n${region}\n\n## Acceptance\nNot a test.\n\n## Open-check\nn/a\n`;

test("#1117: a row whose deliverable is NOT A COMMIT files with no Region path", () => {
  const body = rowWith("**Not a commit.** Its deliverable is not a commit: a destination somebody "
    + "provisions, plus the one line of configuration that points at it.");
  assert.equal(regionRefusalReason(body), null,
    "a row that declares itself must file -- #1042's workaround named files it would never touch, and a "
    + "Region typed to satisfy a refusal reserves them for nobody");
  assert.deepEqual(declaredRegionFiles(body), [],
    "and it must reserve NOTHING: this is the clause that pays for the change, because the whole harm "
    + "today is false reservations under B4");
});

test("#1117: a Region that names no path and does NOT say so is still REFUSED", () => {
  const reason = regionRefusalReason(rowWith("The corpus backup destination, on the lab."));
  assert.ok(reason, "a pathless Region with no declaration must refuse");
  assert.match(reason as string, /indistinguishable from one that has none/,
    "and the refusal must say WHY -- an author who forgot needs to know it reserves nothing, not merely "
    + "that a section is wrong");
  assert.match(reason as string, /its deliverable is not a commit/,
    "and it must quote the sentence that satisfies it: follow the refusal exactly and you must pass");
});

test("#1117: a Region that names files is untouched", () => {
  assert.equal(regionRefusalReason(rowWith("```\nscripts/row-file.ts\n```")), null);
});

/** What the claim rule says of a session that already holds one row, whose body is `body`. */
function inBuildReasonOfHeld(body: string): string | null {
  const world = fakeWorld();
  heldRow({ world, session: "worker-judge", number: 908, over: { body } });
  const held = lookupHeldRows("worker-judge", 989, dependenciesOf(world));
  return inBuildReason(present(held, "the rows the session holds"));
}

test("#1117: the declaration's vocabulary is #989's, so the clock and the filer name ONE category", () => {
  const refusal = String(regionRefusalReason(rowWith("The destination.")));
  const quoted = /write `([^`]+)` in the Region section/.exec(refusal)?.[1];
  assert.equal(quoted, "its deliverable is not a commit", "the filer's refusal quotes #989's own words");
  const declared = rowWith(quoted);
  assert.equal(regionRefusalReason(declared), null, "the filer takes a row that says them");
  assert.equal(inBuildReasonOfHeld(declared), null, "and the claim rule reads that row as one with no commit to build");
  assert.match(String(inBuildReasonOfHeld(HELD_BODY)), /#908 is IN BUILD/, "CONTROL: a held row that names a file is in build");
});

test("#1117: the SHARED extractor draws the scope — the two forms that prove which parser runs", () => {

  assert.equal(regionRefusalReason(
    "## What it is\nx\n\n**Region:** its deliverable is not a commit.\n\n"
    + "## Acceptance\nNot a test.\n\n## Open-check\nn/a\n"), null,
  "the inline Region form must be able to carry the declaration, or the refusal is unfollowable");

  assert.ok(regionRefusalReason(
    "## What it is\nx\n\n## Region\nThe destination.\n\n### Why\nIts deliverable is not a commit.\n\n"
    + "## Acceptance\nNot a test.\n\n## Open-check\nn/a\n"),
  "a `###` sub-heading ends the Region section, so a declaration below it is outside the scope B4 reads");
});

test("#1117: the declaration counts only inside the Region section", () => {
  const elsewhere = `## What it is\nIts deliverable is not a commit, they said.\n\n`
    + `## Region\nThe corpus backup destination.\n\n## Acceptance\nNot a test.\n\n## Open-check\nn/a\n`;
  assert.ok(regionRefusalReason(elsewhere),
    "the phrase outside the Region section must not satisfy the declaration");
});

test("#1130: `--milestone \"Out of release\"` alone is accepted -- ALREADY TRUE, asserted so it stays", () => {
  assert.equal(declaresRelease(["--milestone", OUT_OF_RELEASE_MILESTONE]), true);
  assert.equal(declaresRelease([`--milestone=${OUT_OF_RELEASE_MILESTONE}`]), true);
});

test("#1130: the LABEL alone is accepted AND gets the milestone, so filing cannot produce a disagreement", () => {
  const filed = outOfReleaseArgv(["--label", OUT_OF_RELEASE, "--title", "x"]);
  assert.deepEqual(filed.slice(-2), ["--milestone", OUT_OF_RELEASE_MILESTONE],
    "a row declaring itself out of release by label must land in the milestone that says the same thing, "
    + "or it is invisible to every milestone view -- the state that milestone was created to end");
  assert.deepEqual(filed.slice(0, 3), ["--label", OUT_OF_RELEASE, "--title"], "and nothing else moves");
});

test("#1130: an explicit milestone is NOT overridden -- the caller's choice wins", () => {
  const given = ["--label", OUT_OF_RELEASE, "-m", "Road to version one"];
  assert.deepEqual(outOfReleaseArgv(given), given,
    "adding a second --milestone would make `gh` pick one and the filer the other, which is a "
    + "disagreement created by the code that exists to prevent one");
});

test("#1130: neither is still REFUSED, and a row declaring no release is untouched -- the direction that must not weaken", () => {
  assert.equal(declaresRelease(["--title", "x"]), false);
  assert.deepEqual(outOfReleaseArgv(["--title", "x"]), ["--title", "x"]);
  assert.deepEqual(outOfReleaseArgv(["-m", "Road to version one", "--title", "x"]),
    ["-m", "Road to version one", "--title", "x"],
    "a REAL milestone still gets no label -- only `Out of release` is two-faced, and labelling every "
    + "filing would put `out-of-release` on rows that are squarely in the release");
});

/**
 * Asserts that a row declaring itself out of release by milestone is filed with the label beside it, and that the filer's own words stay where they were.
 * @param argv the milestone spelling the filer typed
 */
function assertMilestoneSpellingLabelled(argv: string[]): void {
  const filed = outOfReleaseArgv([...argv, "--title", "x"]);
  assert.deepEqual(filed.slice(-2), ["--label", OUT_OF_RELEASE],
    `${argv.join(" ")}: a row declaring itself out of release by milestone must carry the label that `
    + "says the same thing, or `ready-label-audit.ts`, which reads the LABEL, reports it as drift");
  assert.deepEqual(filed.slice(0, argv.length), argv, "and nothing the filer wrote moves");
}

test("#1962 ACCEPTANCE: the MILESTONE alone gets the label, in every spelling gh takes", () => {
  for (const argv of [["-m", OUT_OF_RELEASE_MILESTONE], ["--milestone", OUT_OF_RELEASE_MILESTONE],
    [`--milestone=${OUT_OF_RELEASE_MILESTONE}`], ["--milestone", "out of release"]]) {
    assertMilestoneSpellingLabelled(argv);
  }
});

test("#1962 ACCEPTANCE: the LABEL alone still gets the milestone -- the half #1130 shipped, unweakened", () => {
  const filed = outOfReleaseArgv(["--label", OUT_OF_RELEASE, "--title", "x"]);
  assert.deepEqual(filed.slice(-2), ["--milestone", OUT_OF_RELEASE_MILESTONE]);
});

test("#1962: a row that already says BOTH is untouched -- the fix adds the missing half, never a second copy", () => {
  const both = ["--label", OUT_OF_RELEASE, "--milestone", OUT_OF_RELEASE_MILESTONE, "--title", "x"];
  assert.deepEqual(outOfReleaseArgv(both), both,
    "a second `--label` or `--milestone` would make gh pick one and the filer the other, which is a "
    + "disagreement created by the code that exists to prevent one");
});

test("#1158: the warning reaches the author, and is a warning rather than a refusal", () => {
  const warned = unrecognisedRegionWarning("## Region\n\n`nosuchdir/thing.md`\n");
  assert.match(String(warned), /nosuchdir\/thing\.md/);
  assert.match(String(warned), /WARNING/);
  assert.equal(unrecognisedRegionWarning("## Region\n\n`docs/README.md`\n"), null);
  assert.equal(fileRefusalReason("## Region\n\n`nosuchdir/thing.md`\n\n## Acceptance\n\n`npx tsx --test x.test.ts`\n"),
    fileRefusalReason("## Region\n\n`docs/README.md`\n\n## Acceptance\n\n`npx tsx --test x.test.ts`\n"),
    "a stray path must not change whether the row is refused");
});

const UNRELEASED = FILER.slice(0, FILER.length - RELEASE.length);

const milestoneIn = (argv: readonly string[] | null) => {
  const at = (argv ?? []).indexOf("--milestone");
  return at === -1 ? null : (argv ?? [])[at + 1];
};

/**
 * Asserts that a filing declaring out-of-release by its label files with the Out of release milestone beside it, the label in the filer's spelling.
 * @param spelling the label arguments the filer typed
 */
function assertOutOfReleaseLabelFiles(spelling: string[]): void {
  const { code, created, said } = fileWatching([...UNRELEASED, ...spelling], READ_BACK_OUT_OF_RELEASE,
    OUT_OF_RELEASE_MILESTONE);
  assert.equal(code, 0, `${spelling.join(" ")} declares out-of-release and must file -- said: ${said.slice(0, 160)}`);
  assert.equal(milestoneIn(created), OUT_OF_RELEASE_MILESTONE, `${spelling.join(" ")}: the milestone is added beside the label`);
  const at = (created ?? []).indexOf(spelling[0]);
  assert.deepEqual((created ?? []).slice(at, at + spelling.length), spelling,
    "and the label reaches gh in the filer's own spelling -- gh folds case and reads `-l=`");
}

test("#1393 ACCEPTANCE: every spelling gh takes files with the Out of release milestone, the filer's label spelling unchanged", () => {
  assert.deepEqual(UNRELEASED.includes("--milestone"), false, "the filer declares no milestone of its own");
  for (const spelling of [["--label", "out-of-release,docs"], ["--label=Out-of-release"], ["-l=out-of-release"]]) {
    assertOutOfReleaseLabelFiles(spelling);
  }
});

test("#1393 CONTROL: `--label out-of-release` still files with the milestone, and no label is still refused", () => {
  const exact = fileWatching([...UNRELEASED, "--label", "out-of-release"], READ_BACK_OUT_OF_RELEASE,
    OUT_OF_RELEASE_MILESTONE);
  assert.equal(exact.code, 0);
  assert.equal(milestoneIn(exact.created), OUT_OF_RELEASE_MILESTONE);
  const none = fileWatching(UNRELEASED);
  assert.equal(none.code, 1);
  assert.equal(none.created, null, "refused before anything reaches gh");
  assert.match(none.said, /REFUSING to file a row that declares no release/);
  const other = fileWatching([...UNRELEASED, "--label", "docs"]);
  assert.equal(other.code, 1, "a label that is not out-of-release declares nothing either");
});

/**
 * Asserts that a filing declaring out-of-release by its milestone files WITH the label beside it, the milestone in the filer's spelling.
 * @param spelling the milestone arguments the filer typed
 */
function assertOutOfReleaseMilestoneFiles(spelling: string[]): void {
  const { code, created, said } = fileWatching([...UNRELEASED, ...spelling], READ_BACK_OUT_OF_RELEASE,
    OUT_OF_RELEASE_MILESTONE);
  assert.equal(code, 0, `${spelling.join(" ")} must file -- said: ${said.slice(0, 200)}`);
  assert.deepEqual(labelValuesFromArgv(created ?? []), [OUT_OF_RELEASE],
    `${spelling.join(" ")}: the label is added beside the milestone, or ready:audit reads the row as `
    + "RELEASE DRIFT minted by the tool that filed it");
  const at = (created ?? []).indexOf(spelling[0]);
  assert.deepEqual((created ?? []).slice(at, at + spelling.length), spelling,
    "and the milestone reaches gh in the filer's own spelling -- nothing is rewritten to add the label");
}

test("#1962 ACCEPTANCE, DRIVEN: `--milestone \"Out of release\"` alone files WITH the label -- the shape that filed #1960", () => {
  for (const spelling of [["--milestone", OUT_OF_RELEASE_MILESTONE], ["-m", OUT_OF_RELEASE_MILESTONE],
    [`--milestone=${OUT_OF_RELEASE_MILESTONE}`]]) {
    assertOutOfReleaseMilestoneFiles(spelling);
  }
});

test("#1962 CONTROL: a REAL milestone gets no `out-of-release` label -- the direction that must not weaken", () => {
  const { code, created } = fileWatching(FILER);
  assert.equal(code, 0);
  assert.ok(created, "the filing ran");
  assert.deepEqual(labelValuesFromArgv(created), [],
    "no label at all: the board and lane labels land after the Status move, and this row is not out of release");
});

test("#1962 CONTROL: the MILESTONE this tool added is read back too, not only the one the filer typed", () => {
  const { code, said } = fileWatching([...UNRELEASED, "--label", "out-of-release"],
    READ_BACK_OUT_OF_RELEASE, "");
  assert.equal(code, 2, "filed but unconfirmed is exit 2, never success");
  assert.match(said, /missing: the milestone/, "and the refusal names the half that did not stick");
});

test("#1962 CONTROL: a label the read-back does NOT find is REFUSED, not reported as filed", () => {
  const { code, said } = fileWatching([...UNRELEASED, "--milestone", OUT_OF_RELEASE_MILESTONE], {},
    OUT_OF_RELEASE_MILESTONE);
  assert.equal(code, 2, "filed but unconfirmed is exit 2, never success");
  assert.match(said, /the `out-of-release` label/,
    "and the refusal NAMES the half that did not stick, so a reader repairing the row knows which");
});

/**
 * Asserts that the predicates and the argv rewrite agree that a labelled out-of-release filing declares a release.
 * @param argv the label arguments the filer typed
 */
function assertOutOfReleaseLabelAgrees(argv: string[]): void {
  assert.equal(labelsOutOfRelease(argv), true, argv.join(" "));
  assert.equal(declaresRelease(argv), true, `declaresRelease agrees: ${argv.join(" ")}`);
  assert.equal(milestoneIn(outOfReleaseArgv(argv)), OUT_OF_RELEASE_MILESTONE, `outOfReleaseArgv agrees: ${argv.join(" ")}`);
}

test("#1393: labelsOutOfRelease reads every spelling, folds case, and is the one predicate both callers use", () => {
  for (const argv of [["--label", "out-of-release"], ["-l", "docs,out-of-release"], ["--label=OUT-OF-RELEASE"],
    ["-l=out-of-release"]]) {
    assertOutOfReleaseLabelAgrees(argv);
  }
  for (const argv of [["--label", "docs"], ["--title", "out-of-release"], ["-l"], ["--label=out-of-release-ish"]]) {
    assert.equal(labelsOutOfRelease(argv), false, argv.join(" "));
    assert.equal(declaresRelease(argv), false, `declaresRelease agrees: ${argv.join(" ")}`);
  }
});
